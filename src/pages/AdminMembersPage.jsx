import { useCallback, useEffect, useMemo, useState } from 'react';
import AdminNav from '../components/AdminNav';
import {
  createAdminMember,
  deleteAdminMember,
  fetchAdminMembers,
  getUser,
  updateAdminMember,
} from '../utils/auth';

function formatCreatedDate(value) {
  if (!value) return '—';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return '—';
  return parsed.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export default function AdminMembersPage() {
  const currentUser = getUser();
  const [members, setMembers] = useState([]);
  const [domains, setDomains] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  // Filters
  const [search, setSearch] = useState('');
  const [domainFilter, setDomainFilter] = useState('all');
  const [roleFilter, setRoleFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');

  // Add Member form
  const [addName, setAddName] = useState('');
  const [addEmail, setAddEmail] = useState('');
  const [addRegNo, setAddRegNo] = useState('');
  const [addDomain, setAddDomain] = useState('');
  const [addRole, setAddRole] = useState('member');
  const [adding, setAdding] = useState(false);

  // Action feedback + preloader
  const [savingLabel, setSavingLabel] = useState('');
  const [feedback, setFeedback] = useState({ text: '', type: '' });

  // Confirmations & Edit modals
  const [roleConfirm, setRoleConfirm] = useState(null); // { member, newRole }
  const [deleteConfirm, setDeleteConfirm] = useState(null); // member
  const [editingMember, setEditingMember] = useState(null); // { id, name, domain, email }

  const loadMembers = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    const res = await fetchAdminMembers();
    setLoading(false);
    if (!res.ok) {
      setLoadError(res.error || 'Failed to load members');
      return;
    }
    setMembers(res.members);
    setDomains(res.domains);
  }, []);

  useEffect(() => {
    let active = true;
    fetchAdminMembers().then((res) => {
      if (!active) return;
      setLoading(false);
      if (!res.ok) {
        setLoadError(res.error || 'Failed to load members');
        return;
      }
      setMembers(res.members);
      setDomains(res.domains);
    });
    return () => { active = false; };
  }, []);

  const filteredMembers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return members.filter((m) => {
      const isActive = Boolean(m.is_active && !m.deleted_at);
      if (statusFilter === 'active' && !isActive) return false;
      if (statusFilter === 'inactive' && isActive) return false;
      if (roleFilter !== 'all' && m.role !== roleFilter) return false;
      if (domainFilter !== 'all' && (m.domain || '').toLowerCase() !== domainFilter.toLowerCase()) {
        return false;
      }
      if (!q) return true;
      return (
        (m.name || '').toLowerCase().includes(q) ||
        (m.email || '').toLowerCase().includes(q) ||
        (m.reg_no || '').toLowerCase().includes(q) ||
        (m.domain || '').toLowerCase().includes(q)
      );
    });
  }, [members, search, domainFilter, roleFilter, statusFilter]);

  const handleAddMember = async (e) => {
    e.preventDefault();
    setFeedback({ text: '', type: '' });

    if (!addName.trim() || !addEmail.trim()) {
      setFeedback({ text: 'Name and Gmail are required to add a member.', type: 'error' });
      return;
    }

    setAdding(true);
    setSavingLabel('Adding member to database...');
    const res = await createAdminMember({
      name: addName.trim(),
      email: addEmail.trim().toLowerCase(),
      reg_no: addRegNo.trim().toUpperCase(),
      domain: addDomain.trim(),
      role: addRole,
    });
    setAdding(false);
    setSavingLabel('');

    if (!res.ok) {
      setFeedback({ text: res.error || 'Failed to add member.', type: 'error' });
      return;
    }

    setAddName('');
    setAddEmail('');
    setAddRegNo('');
    setAddDomain('');
    setAddRole('member');
    setFeedback({ text: `Added ${res.member.name} (${res.member.email}).`, type: 'success' });
    await loadMembers();
  };

  const confirmRoleChange = async () => {
    if (!roleConfirm) return;
    const { member, newRole } = roleConfirm;
    setRoleConfirm(null);
    setFeedback({ text: '', type: '' });
    setSavingLabel(`Updating role for ${member.name}...`);

    const res = await updateAdminMember(member.id, { role: newRole });
    setSavingLabel('');

    if (!res.ok) {
      setFeedback({ text: res.error || 'Failed to update member role.', type: 'error' });
      return;
    }

    setFeedback({
      text: `Updated ${res.member.name}'s role to ${res.member.role}.`,
      type: 'success',
    });
    await loadMembers();
  };

  const handleEditSave = async (e) => {
    e.preventDefault();
    if (!editingMember) return;
    if (!editingMember.name.trim()) {
      setFeedback({ text: 'Member name cannot be empty.', type: 'error' });
      return;
    }

    const payload = {
      name: editingMember.name.trim(),
      reg_no: editingMember.reg_no.trim().toUpperCase(),
      domain: editingMember.domain.trim(),
    };
    const memberId = editingMember.id;
    setEditingMember(null);
    setFeedback({ text: '', type: '' });
    setSavingLabel('Saving member details...');

    const res = await updateAdminMember(memberId, payload);
    setSavingLabel('');

    if (!res.ok) {
      setFeedback({ text: res.error || 'Failed to update member.', type: 'error' });
      return;
    }

    setFeedback({ text: `Updated profile for ${res.member.name}.`, type: 'success' });
    await loadMembers();
  };

  const confirmSoftDelete = async () => {
    if (!deleteConfirm) return;
    const target = deleteConfirm;
    setDeleteConfirm(null);
    setFeedback({ text: '', type: '' });
    setSavingLabel(`Deactivating ${target.name}...`);

    const res = await deleteAdminMember(target.id);
    setSavingLabel('');

    if (!res.ok) {
      setFeedback({ text: res.error || 'Failed to remove member.', type: 'error' });
      return;
    }

    setFeedback({
      text: `${target.name} has been deactivated (attendance history preserved).`,
      type: 'success',
    });
    await loadMembers();
  };

  const handleReactivate = async (member) => {
    setFeedback({ text: '', type: '' });
    setSavingLabel(`Reactivating ${member.name}...`);
    const res = await updateAdminMember(member.id, { is_active: true });
    setSavingLabel('');

    if (!res.ok) {
      setFeedback({ text: res.error || 'Failed to reactivate member.', type: 'error' });
      return;
    }
    setFeedback({ text: `Reactivated ${res.member.name}.`, type: 'success' });
    await loadMembers();
  };

  return (
    <div
      className="min-h-screen bg-[#0A0C10] text-white overflow-x-clip"
      style={{
        backgroundImage:
          'linear-gradient(to right,rgba(255,255,255,0.03) 1px,transparent 1px),linear-gradient(to bottom,rgba(255,255,255,0.03) 1px,transparent 1px)',
        backgroundSize: '80px 80px',
      }}
    >
      <AdminNav />

      {/* Saving Preloader Overlay */}
      {savingLabel && (
        <div
          role="status"
          aria-live="polite"
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="bg-[#111318] border border-[#FF9900]/40 rounded-xl p-8 max-w-sm w-full text-center space-y-4 shadow-2xl">
            <div className="mx-auto h-10 w-10 rounded-full border-2 border-white/15 border-t-[#FF9900] animate-spin" />
            <p className="font-mono text-sm text-[#FF9900] font-semibold">{savingLabel}</p>
          </div>
        </div>
      )}

      {/* Role Change Confirmation Modal */}
      {roleConfirm && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-[#111318] border border-[#FF9900]/40 rounded-xl p-6 max-w-md w-full space-y-4 shadow-2xl">
            <h3 className="font-mono text-base font-bold uppercase tracking-wider text-[#FF9900]">
              Confirm Role Change
            </h3>
            <p className="text-sm text-white/80 leading-relaxed">
              Change <strong className="text-white">{roleConfirm.member.name}</strong> ({roleConfirm.member.email}) from{' '}
              <span className="font-mono text-white">{roleConfirm.member.role}</span> to{' '}
              <span className="font-mono text-[#FF9900] font-bold">{roleConfirm.newRole}</span>?
            </p>
            <div className="flex gap-3 pt-2">
              <button
                type="button"
                onClick={confirmRoleChange}
                className="flex-1 bg-[#FF9900] text-[#111] font-mono text-xs font-bold py-2.5 rounded-lg uppercase tracking-widest hover:bg-[#ffaa22] cursor-pointer"
              >
                Confirm
              </button>
              <button
                type="button"
                onClick={() => setRoleConfirm(null)}
                className="flex-1 bg-white/5 border border-white/15 text-white font-mono text-xs py-2.5 rounded-lg uppercase tracking-widest hover:bg-white/10 cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Soft Delete Confirmation Modal */}
      {deleteConfirm && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-[#111318] border border-red-500/40 rounded-xl p-6 max-w-md w-full space-y-4 shadow-2xl">
            <h3 className="font-mono text-base font-bold uppercase tracking-wider text-red-400">
              Deactivate Member?
            </h3>
            <p className="text-sm text-white/80 leading-relaxed">
              <strong className="text-white">{deleteConfirm.name}</strong> ({deleteConfirm.email}) will lose login access, while all past attendance history will be preserved.
            </p>
            <div className="flex gap-3 pt-2">
              <button
                type="button"
                onClick={confirmSoftDelete}
                className="flex-1 bg-red-600 text-white font-mono text-xs font-bold py-2.5 rounded-lg uppercase tracking-widest hover:bg-red-500 cursor-pointer"
              >
                Deactivate
              </button>
              <button
                type="button"
                onClick={() => setDeleteConfirm(null)}
                className="flex-1 bg-white/5 border border-white/15 text-white font-mono text-xs py-2.5 rounded-lg uppercase tracking-widest hover:bg-white/10 cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Name & Domain Modal */}
      {editingMember && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleEditSave}
            className="bg-[#111318] border border-white/15 rounded-xl p-6 max-w-md w-full space-y-4 shadow-2xl"
          >
            <h3 className="font-mono text-base font-bold uppercase tracking-wider text-white">
              Edit Member
            </h3>
            <p className="font-mono text-xs text-white/50">{editingMember.email}</p>

            <div>
              <label className="font-mono text-[11px] uppercase tracking-widest text-[#dbc2ad] block mb-1.5">
                Full Name
              </label>
              <input
                type="text"
                value={editingMember.name}
                onChange={(e) => setEditingMember((prev) => ({ ...prev, name: e.target.value }))}
                className="w-full bg-white/5 border border-white/15 rounded-lg px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#FF9900]"
              />
            </div>

            <div>
              <label className="font-mono text-[11px] uppercase tracking-widest text-[#dbc2ad] block mb-1.5">
                Reg No
              </label>
              <input
                type="text"
                value={editingMember.reg_no}
                onChange={(e) => setEditingMember((prev) => ({ ...prev, reg_no: e.target.value }))}
                placeholder="e.g. 23BCE0001"
                className="w-full bg-white/5 border border-white/15 rounded-lg px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#FF9900]"
              />
            </div>

            <div>
              <label className="font-mono text-[11px] uppercase tracking-widest text-[#dbc2ad] block mb-1.5">
                Domain
              </label>
              <input
                type="text"
                value={editingMember.domain}
                onChange={(e) => setEditingMember((prev) => ({ ...prev, domain: e.target.value }))}
                placeholder="e.g. Technical, Design, Management"
                className="w-full bg-white/5 border border-white/15 rounded-lg px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#FF9900]"
              />
            </div>

            <div className="flex gap-3 pt-2">
              <button
                type="submit"
                className="flex-1 bg-[#FF9900] text-[#111] font-mono text-xs font-bold py-2.5 rounded-lg uppercase tracking-widest hover:bg-[#ffaa22] cursor-pointer"
              >
                Save Changes
              </button>
              <button
                type="button"
                onClick={() => setEditingMember(null)}
                className="flex-1 bg-white/5 border border-white/15 text-white font-mono text-xs py-2.5 rounded-lg uppercase tracking-widest hover:bg-white/10 cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </form>
        </div>
      )}

      <main className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-[#FF9900]">
              Member &amp; Role Management
            </p>
            <h1 className="text-2xl sm:text-3xl font-bold text-white mt-1">
              Manage Club Members
            </h1>
          </div>
          <button
            type="button"
            onClick={loadMembers}
            className="font-mono text-xs text-[#dbc2ad] hover:text-white border border-white/15 px-3.5 py-2 rounded-lg flex items-center gap-1.5 self-start sm:self-auto cursor-pointer"
          >
            <span className="material-symbols-outlined text-sm">refresh</span>
            Refresh
          </button>
        </div>

        {/* Feedback Banner */}
        {feedback.text && (
          <div
            className={`border rounded-xl p-4 font-mono text-sm flex items-center gap-2.5 ${
              feedback.type === 'success'
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                : 'border-red-500/40 bg-red-500/10 text-red-300'
            }`}
          >
            <span className="material-symbols-outlined">
              {feedback.type === 'success' ? 'check_circle' : 'error'}
            </span>
            <span>{feedback.text}</span>
          </div>
        )}

        {/* Add Member Form */}
        <section className="border border-white/10 bg-[#111318]/90 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-mono text-xs uppercase tracking-widest text-[#FF9900] font-bold">
              Add / Pre-Register Member
            </h2>
            <span className="font-mono text-[11px] text-white/45">
              Links automatically on first Google sign-in
            </span>
          </div>

          <form onSubmit={handleAddMember} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
            <input
              type="text"
              value={addName}
              onChange={(e) => setAddName(e.target.value)}
              placeholder="Full Name"
              className="bg-white/5 border border-white/15 rounded-lg px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#FF9900] placeholder-white/30"
            />
            <input
              type="email"
              value={addEmail}
              onChange={(e) => setAddEmail(e.target.value)}
              placeholder="Gmail address"
              className="bg-white/5 border border-white/15 rounded-lg px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#FF9900] placeholder-white/30"
            />
            <input
              type="text"
              value={addRegNo}
              onChange={(e) => setAddRegNo(e.target.value)}
              placeholder="Reg No (optional)"
              className="bg-white/5 border border-white/15 rounded-lg px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#FF9900] placeholder-white/30"
            />
            <input
              type="text"
              value={addDomain}
              onChange={(e) => setAddDomain(e.target.value)}
              placeholder="Domain (e.g. Technical)"
              className="bg-white/5 border border-white/15 rounded-lg px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#FF9900] placeholder-white/30"
            />
            <select
              value={addRole}
              onChange={(e) => setAddRole(e.target.value)}
              className="bg-[#0A0C10] border border-white/15 rounded-lg px-3.5 py-2.5 font-mono text-xs text-white focus:outline-none focus:border-[#FF9900]"
            >
              <option value="member">Member</option>
              <option value="admin">Admin</option>
            </select>
            <button
              type="submit"
              disabled={adding}
              className="bg-[#FF9900] hover:bg-[#ffaa22] text-[#111] font-mono text-xs font-bold uppercase tracking-widest py-2.5 px-4 rounded-lg cursor-pointer disabled:opacity-50"
            >
              {adding ? 'Adding...' : 'Add Member'}
            </button>
          </form>
        </section>

        {/* Search & Filters */}
        <section className="flex flex-col md:flex-row gap-3">
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by name, Gmail, or domain..."
            className="flex-1 bg-white/5 border border-white/15 rounded-lg px-4 py-2.5 text-sm text-white focus:outline-none focus:border-[#FF9900] placeholder-white/30"
          />

          <select
            value={domainFilter}
            onChange={(e) => setDomainFilter(e.target.value)}
            className="bg-[#111318] border border-white/15 rounded-lg px-3.5 py-2.5 font-mono text-xs text-[#dbc2ad] focus:outline-none focus:border-[#FF9900]"
          >
            <option value="all">All Domains</option>
            {domains.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>

          <select
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value)}
            className="bg-[#111318] border border-white/15 rounded-lg px-3.5 py-2.5 font-mono text-xs text-[#dbc2ad] focus:outline-none focus:border-[#FF9900]"
          >
            <option value="all">All Roles</option>
            <option value="admin">Admin</option>
            <option value="member">Member</option>
          </select>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="bg-[#111318] border border-white/15 rounded-lg px-3.5 py-2.5 font-mono text-xs text-[#dbc2ad] focus:outline-none focus:border-[#FF9900]"
          >
            <option value="all">All Statuses</option>
            <option value="active">Active Only</option>
            <option value="inactive">Deactivated</option>
          </select>
        </section>

        {/* Members Table */}
        <section className="border border-white/10 bg-[#111318]/90 rounded-xl overflow-hidden">
          {loading ? (
            <div className="p-12 text-center font-mono text-sm text-[#dbc2ad]">
              Loading members…
            </div>
          ) : loadError ? (
            <div className="p-12 text-center font-mono text-sm text-red-300">
              {loadError}
            </div>
          ) : filteredMembers.length === 0 ? (
            <div className="p-12 text-center font-mono text-sm text-white/50">
              No members match the current filters.
            </div>
          ) : (
            <>
              {/* Mobile Card View */}
              <div className="md:hidden divide-y divide-white/10">
                {filteredMembers.map((member) => {
                  const isActive = Boolean(member.is_active && !member.deleted_at);
                  const isSelf = currentUser?.id === member.id;
                  const disableRoleChange = member.is_super_admin || isSelf || !isActive;

                  return (
                    <div
                      key={member.id}
                      className={`p-4 space-y-3 ${!isActive ? 'opacity-65' : ''}`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-sm font-semibold text-white">{member.name}</span>
                            {member.is_super_admin && (
                              <span className="font-mono text-[10px] uppercase tracking-wider px-2 py-0.5 rounded bg-[#FF9900]/20 text-[#FF9900] border border-[#FF9900]/40">
                                Super admin
                              </span>
                            )}
                            {!isActive && (
                              <span className="font-mono text-[10px] uppercase tracking-wider px-2 py-0.5 rounded bg-red-500/15 text-red-300 border border-red-500/30">
                                Deactivated
                              </span>
                            )}
                          </div>
                          <p className="font-mono text-[11px] text-[#dbc2ad] break-all mt-0.5">
                            {member.email}
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-xs text-white/75">
                        <span>Reg: {member.reg_no || '—'}</span>
                        <span>Domain: {member.domain || '—'}</span>
                        <span className="text-white/50">Joined: {formatCreatedDate(member.created_at)}</span>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <select
                          value={member.role}
                          disabled={disableRoleChange}
                          onChange={(e) => {
                            const nextRole = e.target.value;
                            if (nextRole !== member.role) {
                              setRoleConfirm({ member, newRole: nextRole });
                            }
                          }}
                          className={`bg-[#0A0C10] border rounded-md px-3 py-1.5 font-mono text-xs focus:outline-none focus:border-[#FF9900] ${
                            member.role === 'admin'
                              ? 'border-[#FF9900]/40 text-[#FF9900]'
                              : 'border-white/15 text-white'
                          } disabled:opacity-50`}
                        >
                          <option value="member">member</option>
                          <option value="admin">admin</option>
                        </select>

                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              setEditingMember({
                                id: member.id,
                                name: member.name,
                                reg_no: member.reg_no || '',
                                domain: member.domain || '',
                                email: member.email,
                              })
                            }
                            className="font-mono text-xs text-[#dbc2ad] hover:text-white border border-white/15 px-3 py-1.5 rounded cursor-pointer"
                          >
                            Edit
                          </button>

                          {isActive ? (
                            <button
                              type="button"
                              disabled={member.is_super_admin || isSelf}
                              onClick={() => setDeleteConfirm(member)}
                              className="font-mono text-xs text-red-300 hover:bg-red-500/15 border border-red-500/30 px-3 py-1.5 rounded cursor-pointer disabled:opacity-35"
                            >
                              Remove
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => handleReactivate(member)}
                              className="font-mono text-xs text-emerald-300 hover:bg-emerald-500/15 border border-emerald-500/30 px-3 py-1.5 rounded cursor-pointer"
                            >
                              Reactivate
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Desktop Table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-white/10 bg-white/[0.03] font-mono text-[10px] uppercase tracking-widest text-[#dbc2ad]">
                      <th className="py-3.5 px-4">Name</th>
                      <th className="py-3.5 px-4">Reg No</th>
                      <th className="py-3.5 px-4">Gmail</th>
                      <th className="py-3.5 px-4">Domain</th>
                      <th className="py-3.5 px-4">Role</th>
                      <th className="py-3.5 px-4">Created</th>
                      <th className="py-3.5 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5">
                    {filteredMembers.map((member) => {
                      const isActive = Boolean(member.is_active && !member.deleted_at);
                      const isSelf = currentUser?.id === member.id;
                      const disableRoleChange = member.is_super_admin || isSelf || !isActive;

                      return (
                        <tr
                          key={member.id}
                          className={`hover:bg-white/[0.02] ${!isActive ? 'opacity-60' : ''}`}
                        >
                          <td className="py-3.5 px-4">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-medium text-white">{member.name}</span>
                              {member.is_super_admin && (
                                <span className="font-mono text-[10px] uppercase tracking-wider px-2 py-0.5 rounded bg-[#FF9900]/20 text-[#FF9900] border border-[#FF9900]/40">
                                  Super admin
                                </span>
                              )}
                              {!isActive && (
                                <span className="font-mono text-[10px] uppercase tracking-wider px-2 py-0.5 rounded bg-red-500/15 text-red-300 border border-red-500/30">
                                  Deactivated
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-3.5 px-4 font-mono text-xs text-white/80">
                            {member.reg_no || '—'}
                          </td>
                          <td className="py-3.5 px-4 font-mono text-xs text-[#dbc2ad]">
                            {member.email}
                          </td>
                          <td className="py-3.5 px-4 font-mono text-xs text-white/80">
                            {member.domain || '—'}
                          </td>
                          <td className="py-3.5 px-4">
                            <select
                              value={member.role}
                              disabled={disableRoleChange}
                              title={
                                member.is_super_admin
                                  ? 'Super admin role cannot be changed'
                                  : isSelf
                                    ? 'You cannot demote yourself'
                                    : undefined
                              }
                              onChange={(e) => {
                                const nextRole = e.target.value;
                                if (nextRole !== member.role) {
                                  setRoleConfirm({ member, newRole: nextRole });
                                }
                              }}
                              className={`bg-[#0A0C10] border rounded-md px-2.5 py-1.5 font-mono text-xs focus:outline-none focus:border-[#FF9900] ${
                                member.role === 'admin'
                                  ? 'border-[#FF9900]/40 text-[#FF9900]'
                                  : 'border-white/15 text-white'
                              } disabled:opacity-50 disabled:cursor-not-allowed`}
                            >
                              <option value="member">member</option>
                              <option value="admin">admin</option>
                            </select>
                          </td>
                          <td className="py-3.5 px-4 font-mono text-xs text-white/60">
                            {formatCreatedDate(member.created_at)}
                          </td>
                          <td className="py-3.5 px-4 text-right space-x-2 whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() =>
                                setEditingMember({
                                  id: member.id,
                                  name: member.name,
                                  reg_no: member.reg_no || '',
                                  domain: member.domain || '',
                                  email: member.email,
                                })
                              }
                              className="font-mono text-xs text-[#dbc2ad] hover:text-white border border-white/15 px-2.5 py-1 rounded cursor-pointer"
                            >
                              Edit
                            </button>

                            {isActive ? (
                              <button
                                type="button"
                                disabled={member.is_super_admin || isSelf}
                                onClick={() => setDeleteConfirm(member)}
                                className="font-mono text-xs text-red-300 hover:bg-red-500/15 border border-red-500/30 px-2.5 py-1 rounded cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
                              >
                                Remove
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => handleReactivate(member)}
                                className="font-mono text-xs text-emerald-300 hover:bg-emerald-500/15 border border-emerald-500/30 px-2.5 py-1 rounded cursor-pointer"
                              >
                                Reactivate
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}

          <div className="px-4 py-3 border-t border-white/10 bg-white/[0.02] font-mono text-[11px] text-[#dbc2ad]">
            Showing {filteredMembers.length} of {members.length} members
          </div>
        </section>
      </main>
    </div>
  );
}
