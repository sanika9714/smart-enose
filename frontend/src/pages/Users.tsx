import { type Role, type User, formatDate, keys } from '@enose/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Users as UsersIcon } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { Button, Card, Dialog, Empty, Field, FormError, PageHeader, QueryView, errorMessage, useToast } from '../components/ui';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';

export function Users() {
  const { user: me } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: keys.users, queryFn: api.users });
  const [adding, setAdding] = useState(false);

  const update = useMutation({
    mutationFn: ({ id, ...body }: { id: number; role?: Role; is_active?: boolean; is_approved?: boolean }) => api.updateUser(id, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.users }),
    onError: (e) => toast(errorMessage(e), 'error'),
  });

  return (
    <>
      <PageHeader
        title="Users"
        description="Admins manage devices and users. Viewers can monitor, acknowledge alerts and record sessions."
        actions={
          <Button variant="primary" onClick={() => setAdding(true)}>
            <Plus size={16} /> Add user
          </Button>
        }
      />
      <Card flush>
        <QueryView query={q} empty={(u) => u.length === 0} emptyView={<Empty icon={<UsersIcon size={20} />} title="No users" />}>
          {(users) => (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Email</th>
                    <th>Role</th>
                    <th>Status</th>
                    <th>Added</th>
                  </tr>
                </thead>
                <tbody>
                  {users.map((u: User) => {
                    const self = u.id === me?.id;
                    return (
                      <tr key={u.id}>
                        <td style={{ fontWeight: 600 }}>
                          {u.name} {self && <span className="faint">(you)</span>}
                        </td>
                        <td>{u.email}</td>
                        <td>
                          <select
                            className="select"
                            style={{ width: 120, height: 32 }}
                            aria-label={`Role for ${u.name}`}
                            value={u.role}
                            disabled={self}
                            onChange={(e) => update.mutate({ id: u.id, role: e.target.value as Role })}
                          >
                            <option value="viewer">Viewer</option>
                            <option value="admin">Admin</option>
                          </select>
                        </td>
                        <td>
                          {!u.is_approved ? (
                            <div className="row" style={{ gap: 8 }}>
                              <span className="badge" style={{ color: 'var(--c-medium)', background: 'var(--c-medium-soft)' }}>
                                Pending approval
                              </span>
                              <Button size="sm" variant="primary" onClick={() => update.mutate({ id: u.id, is_approved: true })}>
                                Approve
                              </Button>
                            </div>
                          ) : (
                          <label className="row" style={{ gap: 8 }}>
                            <input
                              type="checkbox"
                              checked={u.is_active}
                              disabled={self}
                              onChange={(e) => update.mutate({ id: u.id, is_active: e.target.checked })}
                            />
                            {u.is_active ? 'Active' : 'Disabled'}
                          </label>
                          )}
                        </td>
                        <td className="muted">{formatDate(u.created_at)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </QueryView>
      </Card>
      {adding && (
        <AddUser
          onClose={() => setAdding(false)}
          onSaved={() => {
            setAdding(false);
            qc.invalidateQueries({ queryKey: keys.users });
            toast('User added');
          }}
        />
      )}
    </>
  );
}

function AddUser({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<Role>('viewer');
  const save = useMutation({ mutationFn: () => api.createUser({ name: name.trim(), email: email.trim(), password, role }), onSuccess: onSaved });

  function submit(e: FormEvent) {
    e.preventDefault();
    save.mutate();
  }
  return (
    <Dialog open onClose={onClose} title="Add a user" description="Share the password with them; they can change it in Settings.">
      <form className="stack" style={{ gap: 16 }} onSubmit={submit}>
        <FormError error={save.error} />
        <Field label="Name" htmlFor="u-name">
          <input id="u-name" className="input" required maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Email" htmlFor="u-email">
          <input id="u-email" className="input" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <div className="form-grid">
          <Field label="Temporary password" htmlFor="u-pw" hint="At least 8 characters">
            <input id="u-pw" className="input" type="text" required minLength={8} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          </Field>
          <Field label="Role" htmlFor="u-role">
            <select id="u-role" className="select" value={role} onChange={(e) => setRole(e.target.value as Role)}>
              <option value="viewer">Viewer</option>
              <option value="admin">Admin</option>
            </select>
          </Field>
        </div>
        <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" loading={save.isPending}>
            Add user
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
