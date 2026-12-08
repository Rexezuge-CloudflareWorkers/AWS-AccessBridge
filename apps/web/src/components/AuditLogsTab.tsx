'use client';

import type { ShowMessage } from '../hooks/useToast';
import { Fragment, useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatUnixTimestamp } from '../lib/format';
import { useResource } from '../hooks/useResource';
import { totalPages as countPages } from '../lib/pagination';
import { httpStatusColor } from '../lib/presentation';
import { EmptyState, Spinner } from '@rexezuge/web';
import { Pagination } from '@rexezuge/web';
import { queryAuditLogs } from '../services/auditService';
import type { AuditLogEntry } from '../services/auditService';
import { cardStyle, tableCardStyle, inputStyle, btnBlueStyle, thStyle, tdStyle } from '../lib/legacyStyles';

interface AuditLogsTabProps {
  showMessage: ShowMessage;
}

// Module-level so "no data yet" keeps one identity across renders.
const NO_LOGS: AuditLogEntry[] = [];

const styles = {
  card: { ...cardStyle, padding: '16px' },
  tableCard: tableCardStyle,
  input: { ...inputStyle, width: 'auto', padding: '8px 12px' },
  btnBlue: { ...btnBlueStyle, padding: '8px 16px' },
  table: {
    width: '100%',
    borderCollapse: 'collapse' as const,
  } as React.CSSProperties,
  th: thStyle,
  td: tdStyle,
  expandedRow: {
    background: '#181d2a',
    padding: '16px',
    borderTop: '1px solid rgba(55,65,81,0.3)',
  } as React.CSSProperties,
};

export default function AuditLogsTab({ showMessage: _showMessage }: AuditLogsTabProps) {
  const { t, i18n } = useTranslation();
  const [expandedLog, setExpandedLog] = useState<string | null>(null);
  const [hoveredRow, setHoveredRow] = useState<string | null>(null);

  // Filters
  const [filterEmail, setFilterEmail] = useState('');
  const [filterAction, setFilterAction] = useState('');
  const [focusedInput, setFocusedInput] = useState<string | null>(null);
  const [page, setPage] = useState(0);
  const pageSize = 25;

  // Typing a filter and paging both change the fetcher, so responses can arrive
  // out of order; the request guard inside `useResource` keeps a slow earlier
  // query from rendering under a newer filter selection.
  const fetchLogs = useCallback(
    () =>
      queryAuditLogs({
        userEmail: filterEmail.trim() || undefined,
        action: filterAction.trim() || undefined,
        limit: pageSize,
        offset: page * pageSize,
      }),
    [filterEmail, filterAction, page],
  );
  // The API's own message is shown when there is one: a bare "Failed to load audit
  // logs" hid the difference between an expired session, a rejected admin action,
  // and a backend error the user could report.
  const { data, error, isLoading, refresh } = useResource(fetchLogs, { errorFallback: t('audit.loadError', 'Failed to load audit logs') });
  const logs = data?.logs ?? NO_LOGS;
  const total = data?.total ?? 0;
  const totalPages = countPages(total, pageSize);

  const getInputStyle = (name: string): React.CSSProperties => ({
    ...styles.input,
    borderColor: focusedInput === name ? '#3b82f6' : '#374151',
  });

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
      {/* Filter bar */}
      <div style={styles.card}>
        <div style={{ display: 'flex', gap: '16px', alignItems: 'flex-end', flexWrap: 'wrap' }}>
          <div>
            <label className="font-medium" style={{ display: 'block', fontSize: '12px', color: '#9ca3af', marginBottom: '6px' }}>
              {t('audit.emailFilter', 'User Email')}
            </label>
            <input
              type="text"
              value={filterEmail}
              onChange={(e) => {
                setFilterEmail(e.target.value);
                setPage(0);
              }}
              placeholder={t('audit.emailPlaceholder', 'Filter by email')}
              className="text-sm"
              style={getInputStyle('email')}
              onFocus={() => setFocusedInput('email')}
              onBlur={() => setFocusedInput(null)}
            />
          </div>
          <div>
            <label className="font-medium" style={{ display: 'block', fontSize: '12px', color: '#9ca3af', marginBottom: '6px' }}>
              {t('audit.actionHeader', 'Action')}
            </label>
            <input
              type="text"
              value={filterAction}
              onChange={(e) => {
                setFilterAction(e.target.value);
                setPage(0);
              }}
              placeholder={t('audit.actionPlaceholder', 'e.g. ASSUME_ROLE')}
              className="text-sm"
              style={getInputStyle('action')}
              onFocus={() => setFocusedInput('action')}
              onBlur={() => setFocusedInput(null)}
            />
          </div>
          <button
            onClick={() => void refresh()}
            className="text-sm font-medium"
            style={styles.btnBlue}
            onMouseEnter={(e) => (e.currentTarget.style.background = '#1d4ed8')}
            onMouseLeave={(e) => (e.currentTarget.style.background = '#2563eb')}
          >
            {t('common.refresh', 'Refresh')}
          </button>
          <span className="text-sm" style={{ color: '#6b7280', marginLeft: 'auto' }}>
            {t('audit.totalEntries', '{{total}} total entries', { total })}
          </span>
        </div>
      </div>

      {/* Loading spinner */}
      {isLoading && <Spinner size={24} />}

      {/* Error state */}
      {!isLoading && error && (
        <div style={{ background: 'rgba(127, 29, 29, 0.3)', color: '#fca5a5', padding: '12px 16px', borderRadius: '12px' }}>{error}</div>
      )}

      {/* Empty state */}
      {!isLoading && !error && logs.length === 0 && (
        <div style={{ color: '#6b7280' }}>
          <EmptyState message={<span style={{ fontSize: '14px' }}>{t('audit.emptyTitle', 'No audit logs found.')}</span>} />
        </div>
      )}

      {/* Table */}
      {!isLoading && logs.length > 0 && (
        <div style={styles.tableCard}>
          <table style={styles.table} className="text-sm">
            <thead>
              <tr>
                <th className="font-medium text-xs" style={styles.th}>
                  {t('audit.timeHeader', 'Time')}
                </th>
                <th className="font-medium text-xs" style={styles.th}>
                  {t('audit.userHeader', 'User')}
                </th>
                <th className="font-medium text-xs" style={styles.th}>
                  {t('audit.actionHeader', 'Action')}
                </th>
                <th className="font-medium text-xs" style={styles.th}>
                  {t('audit.methodHeader', 'Method')}
                </th>
                <th className="font-medium text-xs" style={styles.th}>
                  {t('audit.statusHeader', 'Status')}
                </th>
                <th className="font-medium text-xs" style={styles.th}>
                  IP
                </th>
              </tr>
            </thead>
            <tbody>
              {logs.map((log) => (
                // Keyed `Fragment`, not `<>…</>`: a bare fragment in a list has no
                // key of its own, so React could not tell one log's two rows from
                // another's and warned on every render. The inner `key`s did not
                // help — they key children *within* the fragment, not the array
                // element itself.
                <Fragment key={log.logId}>
                  <tr
                    className="cursor-pointer"
                    style={{
                      ...styles.td,
                      background: hoveredRow === log.logId ? '#252d3d' : 'transparent',
                      transition: 'background 0.15s',
                    }}
                    onClick={() => setExpandedLog(expandedLog === log.logId ? null : log.logId)}
                    onMouseEnter={() => setHoveredRow(log.logId)}
                    onMouseLeave={() => setHoveredRow(null)}
                  >
                    <td className="whitespace-nowrap" style={{ ...styles.td, color: '#d1d5db' }}>
                      {formatUnixTimestamp(log.timestamp, i18n.resolvedLanguage ?? 'en')}
                    </td>
                    <td style={{ ...styles.td, color: '#d1d5db' }}>
                      <div className="truncate" style={{ maxWidth: '200px' }} title={log.userEmail}>
                        {log.userEmail}
                      </div>
                    </td>
                    <td className="font-medium" style={{ ...styles.td, color: 'white' }}>
                      {log.action}
                    </td>
                    <td style={{ ...styles.td, color: '#9ca3af' }}>{log.method}</td>
                    <td className="font-mono" style={{ ...styles.td, color: httpStatusColor(log.statusCode) }}>
                      {log.statusCode}
                    </td>
                    <td className="text-xs" style={{ ...styles.td, color: '#6b7280' }}>
                      {log.ipAddress || '-'}
                    </td>
                  </tr>
                  {expandedLog === log.logId && (
                    <tr>
                      <td colSpan={6} style={styles.expandedRow}>
                        <div className="text-xs" style={{ display: 'flex', flexDirection: 'column', gap: '6px', color: '#d1d5db' }}>
                          <div>
                            <span className="font-medium" style={{ color: '#6b7280' }}>
                              {t('audit.pathLabel', 'Path:')}
                            </span>{' '}
                            <span className="font-mono">{log.path}</span>
                          </div>
                          {log.resource && (
                            <div>
                              <span className="font-medium" style={{ color: '#6b7280' }}>
                                {t('audit.resourceLabel', 'Resource:')}
                              </span>{' '}
                              {log.resource}
                            </div>
                          )}
                          {log.detail && (
                            <div>
                              <span className="font-medium" style={{ color: '#6b7280' }}>
                                {t('audit.detailLabel', 'Detail:')}
                              </span>{' '}
                              {log.detail}
                            </div>
                          )}
                          {log.userAgent && (
                            <div>
                              <span className="font-medium" style={{ color: '#6b7280' }}>
                                {t('audit.userAgentLabel', 'User Agent:')}
                              </span>{' '}
                              {log.userAgent}
                            </div>
                          )}
                          <div>
                            <span className="font-medium" style={{ color: '#6b7280' }}>
                              {t('audit.logIdLabel', 'Log ID:')}
                            </span>{' '}
                            <span className="font-mono">{log.logId}</span>
                          </div>
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Pagination */}
      <Pagination page={page + 1} pageCount={totalPages} onChange={(p) => setPage(p - 1)} variant="compact" />
    </div>
  );
}
