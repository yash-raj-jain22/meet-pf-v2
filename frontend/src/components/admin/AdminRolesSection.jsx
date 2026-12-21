import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Lock, Plus, Shield, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { adminApi } from '@/api/endpoints';
import { getApiErrorMessage } from '@/api/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge, Card } from '@/components/ui/surfaces';

export function AdminRolesSection() {
  const queryClient = useQueryClient();
  const { data, isLoading } = useQuery({
    queryKey: ['admin-roles'],
    queryFn: adminApi.roles,
  });
  const { data: usersData } = useQuery({
    queryKey: ['admin-users-for-roles'],
    queryFn: () => adminApi.users({ q: '', status: 'all' }),
  });

  const [selectedKey, setSelectedKey] = useState('super_admin');
  const [newKey, setNewKey] = useState('');
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [targetUserId, setTargetUserId] = useState('');
  const [assignRoleKey, setAssignRoleKey] = useState('');

  const roles = data?.roles || [];
  const allPermissions = data?.permissions || [];
  const history = data?.history || [];
  const activeRole = roles.find((r) => r.key === selectedKey) || roles[0] || null;
  const assignableUsers = (usersData?.users || []).filter((u) => u.role !== 'owner');

  const createMutation = useMutation({
    mutationFn: () =>
      adminApi.createRole({
        key: newKey.trim(),
        name: newName.trim(),
        description: newDesc.trim(),
        permissions: ['view_overview'],
      }),
    onSuccess: (res) => {
      toast.success(`Role "${res.role.name}" created`);
      setNewKey('');
      setNewName('');
      setNewDesc('');
      setSelectedKey(res.role.key);
      queryClient.invalidateQueries({ queryKey: ['admin-roles'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const updatePermsMutation = useMutation({
    mutationFn: ({ key, permissions }) => adminApi.updateRole(key, { permissions }),
    onSuccess: () => {
      toast.success('Role permissions updated (affected admin sessions refreshed)');
      queryClient.invalidateQueries({ queryKey: ['admin-roles'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const deleteMutation = useMutation({
    mutationFn: adminApi.deleteRole,
    onSuccess: () => {
      toast.success('Custom role deleted');
      setSelectedKey('owner');
      queryClient.invalidateQueries({ queryKey: ['admin-roles'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const assignMutation = useMutation({
    mutationFn: () => adminApi.assignUserRole(targetUserId, assignRoleKey),
    onSuccess: () => {
      toast.success('User role updated and existing sessions revoked');
      queryClient.invalidateQueries({ queryKey: ['admin-roles'] });
      queryClient.invalidateQueries({ queryKey: ['admin-users-for-roles'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const togglePermission = (perm) => {
    if (!activeRole || activeRole.isProtectedOwner) return;
    const has = activeRole.permissions.includes(perm);
    const next = has
      ? activeRole.permissions.filter((p) => p !== perm)
      : [...activeRole.permissions, perm];
    updatePermsMutation.mutate({ key: activeRole.key, permissions: next });
  };

  if (isLoading) return <Card className="p-6 text-sm">Loading roles &amp; permission matrix...</Card>;

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold flex items-center gap-2">
          <Shield className="h-5 w-5 text-[var(--accent-primary)]" />
          Admin Roles &amp; Permissions (RBAC)
        </h2>
        <p className="text-xs text-[var(--text-secondary)]">
          Configure least-privilege administrative roles enforced on every backend route. Protected Owner authority cannot be overridden.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Role List + Create Custom */}
        <Card className="lg:col-span-4 p-4 space-y-4">
          <div className="space-y-1.5">
            {roles.map((r) => (
              <button
                key={r.key}
                type="button"
                onClick={() => setSelectedKey(r.key)}
                className={`flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-xs cursor-pointer transition-colors ${
                  activeRole?.key === r.key
                    ? 'bg-[var(--accent-soft)] text-[var(--accent-primary)] font-semibold'
                    : 'hover:bg-[var(--bg-surface-subtle)]'
                }`}
              >
                <div className="min-w-0">
                  <div className="truncate">{r.name}</div>
                  <div className="text-[10px] text-[var(--text-muted)]">{r.permissions.length} permissions</div>
                </div>
                {r.isProtectedOwner ? (
                  <Badge variant="warning">Owner</Badge>
                ) : r.isSystem ? (
                  <Badge variant="default">System</Badge>
                ) : (
                  <Badge variant="accent">Custom</Badge>
                )}
              </button>
            ))}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              createMutation.mutate();
            }}
            className="border-t border-[var(--border-subtle)] pt-3 space-y-2 text-xs"
          >
            <div className="font-semibold">Create custom role</div>
            <Input
              value={newKey}
              onChange={(e) => setNewKey(e.target.value)}
              placeholder="key (e.g. billing_auditor)"
              className="h-8 text-xs"
              required
            />
            <Input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Display Name"
              className="h-8 text-xs"
              required
            />
            <Input
              value={newDesc}
              onChange={(e) => setNewDesc(e.target.value)}
              placeholder="Short description"
              className="h-8 text-xs"
            />
            <Button type="submit" size="sm" className="w-full" loading={createMutation.isPending}>
              <Plus className="h-3.5 w-3.5" />
              Create role
            </Button>
          </form>
        </Card>

        {/* Permission Matrix */}
        <Card className="lg:col-span-8 p-5 space-y-4">
          {activeRole && (
            <>
              <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[var(--border-subtle)] pb-3">
                <div>
                  <h3 className="text-base font-semibold flex items-center gap-2">
                    {activeRole.name}
                    {activeRole.isProtectedOwner && <Lock className="h-3.5 w-3.5 text-[var(--warning)]" />}
                  </h3>
                  <p className="text-xs text-[var(--text-secondary)]">{activeRole.description}</p>
                </div>
                {!activeRole.isSystem && !activeRole.isProtectedOwner && (
                  <Button
                    size="sm"
                    variant="destructive"
                    onClick={() => deleteMutation.mutate(activeRole.key)}
                    loading={deleteMutation.isPending}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Delete custom role
                  </Button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                {allPermissions.map((perm) => {
                  const checked = activeRole.permissions.includes(perm);
                  const locked = activeRole.isProtectedOwner || perm === 'manage_roles';
                  return (
                    <label
                      key={perm}
                      className={`flex items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] px-3 py-2 ${
                        locked ? 'opacity-65 cursor-not-allowed' : 'cursor-pointer hover:bg-[var(--bg-surface-subtle)]/50'
                      }`}
                    >
                      <span className="font-mono text-[11px]">{perm}</span>
                      <input
                        type="checkbox"
                        disabled={locked || updatePermsMutation.isPending}
                        checked={checked}
                        onChange={() => togglePermission(perm)}
                      />
                    </label>
                  );
                })}
              </div>
            </>
          )}
        </Card>
      </div>

      {/* Assign Role to User */}
      <Card className="p-5 space-y-4">
        <h3 className="text-sm font-semibold">Assign or Revoke Administrator Role</h3>
        <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 text-xs">
          <div className="sm:col-span-5">
            <select
              value={targetUserId}
              onChange={(e) => setTargetUserId(e.target.value)}
              className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 text-xs"
            >
              <option value="">Select user account...</option>
              {assignableUsers.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name} ({u.email}) {u.adminRoleKey ? `[${u.adminRoleKey}]` : '[member]'}
                </option>
              ))}
            </select>
          </div>
          <div className="sm:col-span-4">
            <select
              value={assignRoleKey}
              onChange={(e) => setAssignRoleKey(e.target.value)}
              className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 text-xs"
            >
              <option value="">Revoke admin role (Standard Member)</option>
              {roles
                .filter((r) => !r.isProtectedOwner)
                .map((r) => (
                  <option key={r.key} value={r.key}>
                    {r.name} ({r.key})
                  </option>
                ))}
            </select>
          </div>
          <div className="sm:col-span-3">
            <Button
              size="sm"
              className="w-full h-9"
              disabled={!targetUserId}
              loading={assignMutation.isPending}
              onClick={() => assignMutation.mutate()}
            >
              Apply role &amp; revoke sessions
            </Button>
          </div>
        </div>

        {history.length > 0 && (
          <div className="border-t border-[var(--border-subtle)] pt-3 space-y-1.5">
            <div className="text-xs font-medium text-[var(--text-secondary)]">Recent role changes</div>
            {history.slice(0, 6).map((h) => (
              <div key={h._id} className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                <span>
                  <strong>{h.actorName}</strong> · {h.action} → {h.targetLabel}
                </span>
                <span>{new Date(h.createdAt).toLocaleString()}</span>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
