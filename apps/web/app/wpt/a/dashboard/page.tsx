"use client";

// S4-B8 — Admin dashboard page (hidden route, read-only reports list)

import { useEffect, useState, type JSX } from "react";
import { useRouter } from "next/navigation";
import {
  loadAdminSession,
  clearAdminSession,
  clearWebSessionIfTokenMatches,
} from "@/lib/web-session";
import { Icon } from "@/wpt/icons";
import { Seal } from "@/wpt/seal";

interface AdminSession {
  adminId: string;
  email: string;
  role: string;
  token: string;
}

interface Report {
  id: string;
  reporterPhoneHash: string;
  reportedPhoneHash: string;
  reportedGroupId: string | null;
  reasonCategory: string;
  status: "pending" | "reviewed" | "actioned" | "dismissed";
  createdAt: string;
  evidenceExpiresAt: string;
  reviewedAt: string | null;
  actionedAt: string | null;
}

/** Audit screens show an absolute timestamp, not a relative chat time. */
function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString([], {
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function AdminDashboardPage(): JSX.Element {
  const router = useRouter();
  const [admin, setAdmin] = useState<AdminSession | null>(null);
  const [reports, setReports] = useState<Report[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>("all");

  useEffect(() => {
    let cancelled = false;

    const init = async () => {
      const session = loadAdminSession();
      if (!session) {
        router.replace("/wpt/a/login");
        return;
      }

      // S4-B8: remove a legacy admin token from the normal user slot before
      // validating this admin session.
      clearWebSessionIfTokenMatches(session.token);

      // Re-validate server-side instead of trusting localStorage.
      try {
        const me = await fetch("/api/admin/me", {
          headers: { Authorization: `Bearer ${session.token}` },
        });
        if (me.status === 401 || me.status === 404) {
          clearAdminSession();
          router.replace("/wpt/a/login");
          return;
        }
        if (me.ok) {
          const data = await me.json();
          if (!cancelled) {
            setAdmin({
              ...session,
              email: data.email ?? session.email,
              role: data.role ?? session.role,
            });
          }
        } else if (!cancelled) {
          setAdmin(session);
        }
      } catch {
        // Backend unreachable: keep the local session and let the reports
        // request surface the network error.
        if (!cancelled) setAdmin(session);
      }

      if (!cancelled) await loadReports("all");
    };

    void init();
    return () => {
      cancelled = true;
    };
  }, [router]);

  const loadReports = async (status: string = statusFilter) => {
    const session = loadAdminSession();
    if (!session) return;

    try {
      setLoading(true);
      setError(null);
      const params = new URLSearchParams();
      if (status !== "all") params.set("status", status);
      params.set("limit", "100");

      const res = await fetch(`/api/admin/reports?${params.toString()}`, {
        headers: { Authorization: `Bearer ${session.token}` },
      });

      if (res.status === 401) {
        clearAdminSession();
        router.replace("/wpt/a/login");
        return;
      }

      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Failed to load reports");
        return;
      }

      setReports(data.reports ?? []);
    } catch {
      setError("Network error");
    } finally {
      setLoading(false);
    }
  };

  const handleLogout = () => {
    clearAdminSession();
    router.replace("/wpt/a/login");
  };

  const getStatusColor = (status: Report["status"]) => {
    switch (status) {
      case "pending": return "var(--admin-status-pending, #F59E0B)";
      case "reviewed": return "var(--admin-status-reviewed, #3B82F6)";
      case "actioned": return "var(--admin-status-actioned, #10B981)";
      case "dismissed": return "var(--admin-status-dismissed, #6B7280)";
    }
  };

  if (!admin) {
    return <div className="admin-loading">Loading…</div>;
  }

  return (
    <main className="admin-dashboard" aria-labelledby="admin-dashboard-title">
      <header className="admin-header">
        <div className="admin-header-left">
          <Seal />
          <h1 id="admin-dashboard-title" className="admin-title">Sealine Admin</h1>
          <span className="admin-badge">Reports Dashboard</span>
        </div>
        <div className="admin-header-right">
          <span className="admin-user">{admin.email} · {admin.role}</span>
          <button type="button" className="admin-logout-btn" onClick={handleLogout}>
            <Icon name="logOut" size={18} /> Sign out
          </button>
        </div>
      </header>

      <div className="admin-toolbar">
        <div className="admin-filters">
          <label htmlFor="status-filter" className="admin-filter-label">Status</label>
          <select
            id="status-filter"
            className="admin-filter-select"
            value={statusFilter}
            onChange={(e) => {
              const next = e.target.value;
              setStatusFilter(next);
              void loadReports(next);
            }}
          >
            <option value="all">All</option>
            <option value="pending">Pending</option>
            <option value="reviewed">Reviewed</option>
            <option value="actioned">Actioned</option>
            <option value="dismissed">Dismissed</option>
          </select>
        </div>
        <div className="admin-count">
          {reports.length} report{reports.length !== 1 ? "s" : ""}
        </div>
      </div>

      {error && <div className="admin-error" role="alert">{error}</div>}

      <div className="admin-table-wrapper">
        {loading ? (
          <div className="admin-loading">Loading reports…</div>
        ) : reports.length === 0 ? (
          <div className="admin-empty">
            <Icon name="doc" size={48} />
            <p>No reports found</p>
            {statusFilter !== "all" && (
              <p className="admin-empty-hint">Try changing the status filter</p>
            )}
          </div>
        ) : (
          <table className="admin-table">
            <thead>
              <tr>
                <th scope="col">Report ID</th>
                <th scope="col">Reporter</th>
                <th scope="col">Reported</th>
                <th scope="col">Category</th>
                <th scope="col">Status</th>
                <th scope="col">Created</th>
                <th scope="col">Reviewed</th>
              </tr>
            </thead>
            <tbody>
              {reports.map((report) => (
                <tr key={report.id}>
                  <td className="admin-id">
                    <code>{report.id.slice(0, 8)}…</code>
                  </td>
                  <td className="admin-hash">
                    <code>{report.reporterPhoneHash.slice(0, 12)}…</code>
                  </td>
                  <td className="admin-hash">
                    <code>{report.reportedPhoneHash.slice(0, 12)}…</code>
                    {report.reportedGroupId && (
                      <span className="admin-group-tag">Group</span>
                    )}
                  </td>
                  <td>
                    <span className="admin-category">{report.reasonCategory}</span>
                  </td>
                  <td>
                    <span
                      className="admin-status-badge"
                      style={{ backgroundColor: getStatusColor(report.status) }}
                    >
                      {report.status}
                    </span>
                  </td>
                  <td className="admin-time">
                    <time dateTime={report.createdAt}>{formatDateTime(report.createdAt)}</time>
                  </td>
                  <td className="admin-time">
                    {report.reviewedAt ? (
                      <time dateTime={report.reviewedAt}>{formatDateTime(report.reviewedAt)}</time>
                    ) : (
                      <span className="admin-na">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </main>
  );
}