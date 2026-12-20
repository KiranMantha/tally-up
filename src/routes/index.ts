import { createForm, For, html, type RouteContext } from 'finewire';
import { groups, store } from '../store';
import { newId } from '../sync';

const split = (members: string) => members.split(',').map((m) => m.trim()).filter(Boolean);

export default (ctx: RouteContext) => {
  const form = createForm({
    name: { value: '', validators: [(c) => !!c.value.trim() || 'Enter a group name'] },
    members: {
      value: '',
      validators: [
        (c) => {
          const names = split(c.value);
          if (names.length < 2) return 'Add at least two members';
          if (names.some((n) => n.length > 100)) return 'Names can be 100 characters at most';
          return new Set(names.map((n) => n.toLowerCase())).size === names.length || 'Member names must be different';
        },
      ],
    },
  });
  const create = ({ name, members }: { name: string; members: string }) => {
    const id = newId();
    store.change('groups', 'POST', { id, name: name.trim(), members: split(members).map((n) => ({ id: newId(), name: n })), expenses: [] });
    ctx.navigate(`/groups/${id}`);
  };

  return html`
    <h1>Your groups</h1>
    ${() => (groups().length ? null : html`<p class="muted">No groups yet. Create one below to start splitting.</p>`)}
    <ul class="groups">
      ${For(groups, (g) => `${g.id} ${g.name} ${g.members.length}`, (g) => html`<li><a class="card group" href=${`/groups/${g.id}`}>
        <strong>${g.name}</strong>
        <small>${g.members.map((m) => m.name).join(', ')}</small>
      </a></li>`)}
    </ul>
    <section class="card">
    <h2>New group</h2>
    <form onsubmit=${form.submit(create)} novalidate>
      <label>Group name <input formControl=${form.fields.name} maxlength="100" /></label>
      <p class="error" role="alert">${() => form.error('name')}</p>
      <label>Members, comma separated <input formControl=${form.fields.members} placeholder="Asha, Ben, Chen" /></label>
      <p class="error" role="alert">${() => form.error('members')}</p>
      <button>Create group</button>
    </form>
    </section>
  `;
};
