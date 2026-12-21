import { type FormEvent, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { STAFF_ROLES, staffPasswordProblem, type StaffRole } from '@ecomm/shared';
import { staffApi, type StaffMember } from '@/api/staff';
import { getErrorMessage } from '@/lib/apiClient';
import { QueryState } from '@/components/QueryState';
import { Pagination } from '@/components/Pagination';
import { Modal } from '@/components/Modal';

const emptyForm = { name: '', email: '', password: '', role: 'staff' as StaffRole };

export function StaffPage() {
  const client = useQueryClient();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [resetting, setResetting] = useState<StaffMember | null>(null);
  const [password, setPassword] = useState('');

  const query = useQuery({
    queryKey: ['staff', page, search],
    queryFn: () => staffApi.list(page, search.trim()),
    placeholderData: keepPreviousData,
  });
  const refresh = () => client.invalidateQueries({ queryKey: ['staff'] });
  const create = useMutation({
    mutationFn: () => staffApi.create(form),
    onSuccess: () => {
      setAdding(false);
      setForm(emptyForm);
      void refresh();
    },
  });
  const update = useMutation({
    mutationFn: (v: { id: string; role?: StaffRole; active?: boolean }) => staffApi.update(v.id, { role: v.role, active: v.active }),
    onSuccess: refresh,
  });
  const reset = useMutation({
    mutationFn: () => staffApi.resetPassword(resetting!.id, password),
    onSuccess: () => {
      setResetting(null);
      setPassword('');
    },
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    create.mutate();
  }

  const problem = (value: string) => (value ? staffPasswordProblem(value) : null);

  return (
    <>
      <div className="topbar">
        <div>
          <h2>Staff</h2>
          <p className="muted">Owner: everything. Manager: all but staff, settings, big refunds and exports. Staff: orders, bookings, stock.</p>
        </div>
        <div className="toolbar">
          <input className="filter-select" type="search" placeholder="Search name or email…" value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
          <button type="button" className="btn btn-primary" onClick={() => setAdding(true)}>Add account</button>
        </div>
      </div>

      {update.error ? <div className="error-box">{getErrorMessage(update.error)}</div> : null}

      <QueryState isLoading={query.isPending} isError={query.isError} error={query.error}
        isEmpty={!query.data?.items.length} emptyMessage="No staff accounts match.">
        <div className="card section-card">
          <table>
            <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Status</th><th>Actions</th></tr></thead>
            <tbody>
              {query.data?.items.map((member) => (
                <tr key={member.id}>
                  <td>{member.name}</td>
                  <td>{member.email}</td>
                  <td>
                    <select className="filter-select" aria-label={`Role of ${member.name}`} value={member.role} disabled={update.isPending}
                      onChange={(e) => update.mutate({ id: member.id, role: e.target.value as StaffRole })}>
                      {STAFF_ROLES.map((role) => <option key={role} value={role}>{role}</option>)}
                    </select>
                  </td>
                  <td>{member.deactivatedAt ? 'Deactivated' : 'Active'}</td>
                  <td>
                    <button type="button" className="btn btn-secondary btn-sm" disabled={update.isPending}
                      onClick={() => update.mutate({ id: member.id, active: Boolean(member.deactivatedAt) })}>
                      {member.deactivatedAt ? 'Reactivate' : 'Deactivate'}
                    </button>{' '}
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => setResetting(member)}>Reset password</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <Pagination page={page} totalPages={query.data?.pagination.totalPages ?? 1} onPage={setPage} />
        </div>
      </QueryState>

      <Modal open={adding} title="Add account" onClose={() => setAdding(false)}>
        <form onSubmit={submit}>
          {create.error ? <div className="error-box">{getErrorMessage(create.error)}</div> : null}
          <label className="form-field">Name
            <input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </label>
          <label className="form-field">Email
            <input required type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          </label>
          <label className="form-field">Password
            <input required type="password" autoComplete="new-password" value={form.password}
              onChange={(e) => setForm({ ...form, password: e.target.value })} />
            {problem(form.password) ? <span className="muted">{problem(form.password)}</span> : null}
          </label>
          <label className="form-field">Role
            <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as StaffRole })}>
              {STAFF_ROLES.map((role) => <option key={role} value={role}>{role}</option>)}
            </select>
          </label>
          <button className="btn btn-primary" type="submit" disabled={create.isPending || Boolean(problem(form.password))}>
            {create.isPending ? 'Saving…' : 'Create'}
          </button>
        </form>
      </Modal>

      <Modal open={Boolean(resetting)} title={`New password for ${resetting?.name ?? ''}`} onClose={() => setResetting(null)}>
        <form onSubmit={(e) => { e.preventDefault(); reset.mutate(); }}>
          {reset.error ? <div className="error-box">{getErrorMessage(reset.error)}</div> : null}
          <label className="form-field">Password
            <input required type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
            {problem(password) ? <span className="muted">{problem(password)}</span> : null}
          </label>
          <button className="btn btn-primary" type="submit" disabled={reset.isPending || Boolean(problem(password))}>Change password</button>
        </form>
      </Modal>
    </>
  );
}
