import { computed, createForm, For, html, signal, type RouteContext } from 'finewire';
import { balances, format, parseAmount, settle, type Expense, type Group } from '../../money';
import { ask, askText } from '../../ask';
import { groups, store } from '../../store';
import { newId } from '../../sync';

function view(group: () => Group, leave: () => void) {
  const { id, members } = group();
  const nameOf = (memberId: string) => members.find((m) => m.id === memberId)?.name ?? '?';
  const expenses = () => group().expenses;
  const balance = () => balances(group());
  const newestFirst = computed(() => [...expenses()].reverse());

  const rename = async () => {
    const name = await askText('Group name', group().name);
    if (name && name !== group().name) store.change(`groups/${id}`, 'PUT', { name });
  };

  const remove = async () => {
    if (!(await ask(`Delete the group "${group().name}" and all its expenses, for everyone? This can't be undone.`))) return;
    leave();
    store.change(`groups/${id}`, 'DELETE');
  };

  const tabs = ['Balances', 'Add expense', 'History'] as const;
  const tab = signal<(typeof tabs)[number]>('Balances');
  // panels are hidden, not removed, so a half-typed expense survives a tab switch
  const away = (name: (typeof tabs)[number]) => () => tab() !== name;

  const addExpense = (fields: Omit<Expense, 'id' | 'date'>) =>
    store.change(`groups/${id}/expenses`, 'POST', { ...fields, id: newId(), date: new Date().toISOString() });
  const saveExpense = (expense: Expense) => store.change(`groups/${id}/expenses/${expense.id}`, 'PUT', expense);
  // the entry being corrected; the same form adds and edits
  const editing = signal<Expense | null>(null);
  const isPayment = () => !!editing()?.payment;

  const form = createForm({
    description: { value: '', validators: [(c) => !!c.value.trim() || 'Enter a description'] },
    amount: {
      value: '',
      validators: [(c) => (parseAmount(c.value) > 0 && parseAmount(c.value) <= 1e11) || 'Enter an amount like 12.50'],
    },
    paidBy: members[0].id,
  });
  const splitWith = signal(members.map((m) => m.id));
  const toggle = (memberId: string) =>
    splitWith.update((list) => (list.includes(memberId) ? list.filter((x) => x !== memberId) : [...list, memberId]));

  const fill = (e: Expense | null) => {
    editing.set(e);
    form.reset();
    splitWith.set(e ? e.splitWith : members.map((m) => m.id));
    if (!e) return;
    form.fields.description.set(e.description);
    form.fields.amount.set(format(e.amount));
    form.fields.paidBy.set(e.paidBy);
    tab.set('Add expense');
  };

  const submit = ({ description, amount, paidBy }: { description: string; amount: string; paidBy: string }) => {
    const fields = { description: description.trim(), amount: parseAmount(amount), paidBy, splitWith: splitWith() };
    const old = editing();
    if (old) {
      const { deleted: _, ...kept } = old; // saving must not undo a delete made meanwhile
      saveExpense({ ...kept, ...fields });
      fill(null);
      tab.set('History');
    } else {
      addExpense({ ...fields, payment: false });
      fill(null);
      form.fields.paidBy.set(paidBy);
      tab.set('Balances');
    }
  };

  return html`
    <div class="title">
      <h1>${() => group().name}</h1>
      <div class="actions">
        <button type="button" class="ghost" onclick=${rename}>Rename</button>
        <button type="button" class="ghost danger" onclick=${remove}>Delete group</button>
      </div>
    </div>
    <div class="tabs" role="group" aria-label="Group sections">
      ${tabs.map((t) => html`<button type="button" aria-pressed=${() => String(tab() === t)} onclick=${() => tab.set(t)}>${t}</button>`)}
    </div>

    <div class="stack" ?hidden=${away('Balances')}>
    <section class="card">
    <h2>Balances</h2>
    <ul class="rows">
      ${members.map((m) => {
        const cents = () => balance().get(m.id)!;
        return html`<li><span class="grow">${m.name}</span><strong class=${() => (cents() < 0 ? 'owes' : 'gets')}>${() =>
          cents() === 0 ? 'settled up' : `${cents() > 0 ? 'gets back' : 'owes'} ${format(Math.abs(cents()))}`}</strong></li>`;
      })}
    </ul>
    </section>

    <section class="card">
    <h2>Settle up</h2>
    <ul class="rows">
      ${() => {
        const payments = settle(balance());
        if (!payments.length) return html`<li class="muted">Nothing to settle.</li>`;
        return payments.map(
          (p) => html`<li><span class="grow">${nameOf(p.from)} pays ${nameOf(p.to)} <strong>${format(p.amount)}</strong></span>
            <button class="ghost" onclick=${() => addExpense({ description: 'Payment', amount: p.amount, paidBy: p.from, splitWith: [p.to], payment: true })}>Mark paid</button></li>`,
        );
      }}
    </ul>
    </section>
    </div>

    <div ?hidden=${away('Add expense')}>
    <section class="card">
    <h2>${() => (!editing() ? 'Add expense' : isPayment() ? 'Edit payment' : 'Edit expense')}</h2>
    <form onsubmit=${form.submit(submit)} novalidate>
      <label ?hidden=${isPayment}>Description <input formControl=${form.fields.description} maxlength="100" /></label>
      <p class="error" role="alert">${() => form.error('description')}</p>
      <label>Amount <input formControl=${form.fields.amount} inputmode="decimal" /></label>
      <p class="error" role="alert">${() => form.error('amount')}</p>
      <label ?hidden=${isPayment}>Paid by
        <select formControl=${form.fields.paidBy}>
          ${members.map((m) => html`<option value=${m.id}>${m.name}</option>`)}
        </select>
      </label>
      <fieldset class="chips" ?hidden=${isPayment}>
        <legend>Split equally between</legend>
        ${members.map((m) => html`<label class="check"><input type="checkbox" checked=${() => splitWith().includes(m.id)} onchange=${() => toggle(m.id)} /> ${m.name}</label>`)}
      </fieldset>
      <button disabled=${() => !splitWith().length}>${() => (editing() ? 'Save changes' : 'Add expense')}</button>
      <button type="button" class="ghost" ?hidden=${() => !editing()} onclick=${() => (fill(null), tab.set('History'))}>Cancel</button>
    </form>
    </section>
    </div>

    <div ?hidden=${away('History')}>
    <section class="card">
    <h2>History</h2>
    ${() => (expenses().length ? null : html`<p class="muted">No expenses yet.</p>`)}
    <ul class="rows">
      ${/* an entry is drawn once per key, so the key has to change when its content does */ ''}
      ${For(newestFirst, (e) => JSON.stringify(e), (e) => {
        const label = `${e.description} ${format(e.amount)}`;
        return html`<li class=${e.deleted ? 'deleted' : ''}>
        <span class="grow">${e.payment ? `${nameOf(e.paidBy)} paid ${nameOf(e.splitWith[0])}` : `${e.description}, paid by ${nameOf(e.paidBy)}`}
        <small>${e.deleted ? 'Deleted. ' : ''}${new Date(e.date).toLocaleDateString()}${e.payment ? '' : `, split: ${e.splitWith.map(nameOf).join(', ')}`}</small></span>
        <strong>${format(e.amount)}</strong>
        ${e.deleted
          ? html`<button type="button" class="ghost" aria-label=${`Restore ${label}`} onclick=${() => saveExpense({ ...e, deleted: false })}>Restore</button>`
          : html`<button type="button" class="ghost" aria-label=${`Edit ${label}`} onclick=${() => fill(e)}>Edit</button>
            <button type="button" class="ghost danger" aria-label=${`Delete ${label}`}
              onclick=${async () => (await ask('Delete this entry? You can restore it from History.')) && store.change(`groups/${id}/expenses/${e.id}`, 'DELETE')}>Delete</button>`}
      </li>`;
      })}
    </ul>
    </section>
    </div>
  `;
}

export default (ctx: RouteContext) => {
  const find = (id: string) => groups().find((g) => g.id === id);
  // a list of zero or one ids: the view is rebuilt only when the group appears or the id changes
  const shown = computed(() => (find(ctx.params().id) ? [ctx.params().id] : []));

  return html`
    <div>${For(shown, (id) => id, (id) => {
      let last = find(id)!; // the view may read once more while a deleted group is leaving
      return view(computed(() => (last = find(id) ?? last)), () => ctx.navigate('/'));
    })}</div>
    ${() => (shown().length ? null : html`<p>This group isn't on this device yet.</p>`)}
  `;
};
