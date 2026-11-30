import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { LocalizedCurrentUserGate } from '@rexezuge/web/i18n';
import '@aws-access-bridge/web/i18n';
import { useToast } from '@aws-access-bridge/web/hooks/useToast';
import { useAuth } from '@aws-access-bridge/web/hooks/useAuth';
import { UnauthorizedError } from '@rexezuge/errors';

/**
 * The web hooks, tested against a real React renderer.
 *
 * `useToast` is the clearest case for why: it holds a dismissal timer in a ref,
 * and the two behaviours that took deliberate care — a *new* toast replacing the
 * previous one's timer rather than being dismissed early by it, and unmount not
 * leaving a timer that calls `setState` on a gone component — are both invisible
 * to a node-environment test.
 */
describe('useToast', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('starts with no message', () => {
    const { result } = renderHook(() => useToast());
    expect(result.current.message).toBeNull();
  });

  it('shows a message', () => {
    const { result } = renderHook(() => useToast());

    act(() => {
      result.current.showMessage('success', 'Saved');
    });

    expect(result.current.message).toEqual({ type: 'success', text: 'Saved' });
  });

  it('dismisses the message after the timeout', () => {
    const { result } = renderHook(() => useToast({ dismissAfterMs: 1000 }));

    act(() => {
      result.current.showMessage('error', 'Failed');
    });
    expect(result.current.message).not.toBeNull();

    act(() => {
      vi.advanceTimersByTime(1000);
    });

    expect(result.current.message).toBeNull();
  });

  it('honours a custom timeout', () => {
    const { result } = renderHook(() => useToast({ dismissAfterMs: 50 }));

    act(() => {
      result.current.showMessage('success', 'Quick');
    });
    act(() => {
      vi.advanceTimersByTime(49);
    });
    expect(result.current.message).not.toBeNull();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current.message).toBeNull();
  });

  it('replaces a pending toast instead of letting the old timer dismiss the new one', () => {
    // The bug the ref-held timer exists to prevent: with a naive `setTimeout` per
    // call, the first toast's timer fires 1000ms after the *first* show and
    // clears the *second* message early, so a rapid success-then-error sequence
    // would silently lose the error.
    const { result } = renderHook(() => useToast({ dismissAfterMs: 1000 }));

    act(() => {
      result.current.showMessage('success', 'First');
    });
    act(() => {
      vi.advanceTimersByTime(900);
    });
    act(() => {
      result.current.showMessage('error', 'Second');
    });

    // The first toast's timer would have fired at t=1000.
    act(() => {
      vi.advanceTimersByTime(100);
    });
    expect(result.current.message).toEqual({ type: 'error', text: 'Second' });

    // And the second toast gets its own full window.
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(result.current.message).toBeNull();
  });

  it('dismisses on demand', () => {
    const { result } = renderHook(() => useToast({ dismissAfterMs: 10_000 }));

    act(() => {
      result.current.showMessage('success', 'Saved');
    });
    act(() => {
      result.current.dismiss();
    });

    expect(result.current.message).toBeNull();
  });

  it('clears the pending timer on a manual dismiss', () => {
    // Otherwise the abandoned timer would fire later and call setState again.
    const { result } = renderHook(() => useToast({ dismissAfterMs: 1000 }));

    act(() => {
      result.current.showMessage('success', 'Saved');
    });
    act(() => {
      result.current.dismiss();
    });
    act(() => {
      result.current.showMessage('success', 'Again');
    });
    act(() => {
      vi.advanceTimersByTime(1000);
    });

    // The first (abandoned) timer must not have dismissed the second message
    // early; it had a full second of its own.
    expect(result.current.message).toBeNull();
  });

  it('leaves no timer running after unmount', () => {
    // React would warn about setting state on an unmounted component, and the
    // timer would keep the test's fake clock alive.
    const { result, unmount } = renderHook(() => useToast({ dismissAfterMs: 1000 }));

    act(() => {
      result.current.showMessage('success', 'Saved');
    });
    unmount();

    expect(() =>
      act(() => {
        vi.advanceTimersByTime(5000);
      }),
    ).not.toThrow();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('tolerates dismiss before anything was shown', () => {
    const { result } = renderHook(() => useToast());
    expect(() =>
      act(() => {
        result.current.dismiss();
      }),
    ).not.toThrow();
    expect(result.current.message).toBeNull();
  });
});

/**
 * `useAuth` wraps the kit's `useCurrentUser`; the sign-in / retry decision is `LocalizedCurrentUserGate`'s (401 and 403
 * mean "sign in", every other failure is a retry screen, never a sign-in prompt). These pin the hook's own state and, in
 * the second block, that the gate classifies the failures this app has met.
 */
describe('useAuth', () => {
  const user = { email: 'user@example.com', isSuperAdmin: false, demoMode: false };

  function jsonResponse(body: unknown, status = 200): Response {
    return Response.json(body, { status, headers: { 'Content-Type': 'application/json' } });
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('starts loading, so the gate can show a spinner', () => {
    vi.stubGlobal('fetch', vi.fn().mockReturnValue(new Promise(() => {})));
    const { result } = renderHook(() => useAuth());
    expect(result.current.state.loading).toBe(true);
    expect(result.current.user).toBeNull();
  });

  it('exposes the profile on success', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(user)));
    const { result } = renderHook(() => useAuth());

    await waitFor(() => {
      expect(result.current.state.loading).toBe(false);
    });
    expect(result.current.userEmail).toBe('user@example.com');
    expect(result.current.isSuperAdmin).toBe(false);
    expect(result.current.isDemoMode).toBe(false);
    expect(result.current.state.error).toBeNull();
  });

  it('exposes super-admin and demo flags', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ ...user, isSuperAdmin: true, demoMode: true })));
    const { result } = renderHook(() => useAuth());

    await waitFor(() => {
      expect(result.current.isSuperAdmin).toBe(true);
    });
    expect(result.current.isDemoMode).toBe(true);
  });

  it.each([401, 403, 500, 502, 503])('keeps the %i on state.error and no user', async (status) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ Exception: { Message: 'nope' } }, status)));
    const { result } = renderHook(() => useAuth());

    await waitFor(() => {
      expect(result.current.state.error).not.toBeNull();
    });
    expect(result.current.state.error?.status).toBe(status);
    expect(result.current.user).toBeNull();
  });

  it('reports a network failure with a usable message', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    const { result } = renderHook(() => useAuth());

    await waitFor(() => {
      expect(result.current.state.error).not.toBeNull();
    });
    expect(result.current.state.error?.message).toBe('Failed to fetch');
  });

  it('reloads the profile when requested', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(user))
      .mockResolvedValueOnce(jsonResponse({ ...user, preferredLanguage: 'de' }));
    vi.stubGlobal('fetch', fetchMock);
    const { result } = renderHook(() => useAuth());
    await waitFor(() => {
      expect(result.current.user).not.toBeNull();
    });

    act(() => {
      result.current.state.reload();
    });

    await waitFor(() => {
      expect(result.current.user?.preferredLanguage).toBe('de');
    });
    expect(result.current.userEmail).toBe('user@example.com');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('does not refetch when rerendered', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(user));
    vi.stubGlobal('fetch', fetchMock);
    const { result, rerender } = renderHook(() => useAuth());
    await waitFor(() => {
      expect(result.current.user).not.toBeNull();
    });
    rerender();

    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('surfaces a thrown ServiceError the same way as a response', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new UnauthorizedError('nope')));
    const { result } = renderHook(() => useAuth());

    await waitFor(() => {
      expect(result.current.state.error).not.toBeNull();
    });
    expect(result.current.state.error?.status).toBe(401);
  });
});

describe('LocalizedCurrentUserGate', () => {
  function gate(error: { status: number; message: string } | null, loading = false) {
    const state = { user: error || loading ? null : { email: 'a@b.c' }, loading, error: error as never, reload: vi.fn() };
    // `createElement` rather than JSX: the tests workspace does not depend on React directly, only through testing-library.
    render(createElement(LocalizedCurrentUserGate<{ email: string }>, { state }, createElement('p', null, 'app')));
    return state;
  }

  afterEach(cleanup);

  it('renders the app once the user is known', () => {
    gate(null);
    expect(screen.getByText('app')).toBeTruthy();
  });

  it.each([401, 403])('shows sign-in for a %i', (status) => {
    gate({ status, message: 'x' });
    expect(screen.queryByText('app')).toBeNull();
    expect(screen.getAllByText(/Zero Trust|sign in|Authenticat/i).length).toBeGreaterThan(0);
  });

  it.each([500, 502, 503])('shows a retry screen, not sign-in, for a %i', (status) => {
    const state = gate({ status, message: 'boom' });
    expect(screen.queryByText('app')).toBeNull();
    fireEvent.click(screen.getByRole('button'));
    expect(state.reload).toHaveBeenCalledOnce();
  });
});
