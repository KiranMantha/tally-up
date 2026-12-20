import { computed, createForm, For, html, signal, type RouteContext } from 'finewire';
import { balances, format, parseAmount, settle, type Expense, type Group } from '../../money';
import { groups, store } from '../../store';
import { newId } from '../../sync';

function view(group: () => Group) {
  const { id, name, members } = group();
  const nameOf = (memberId: string) => members.find((m) => m.id === memberId)?.name ?? '?';
  const expenses = () => group().expenses;
  const balance = () => balances(group());
  const newestFirst = computed(() => [...expenses()].reverse());

  const tabs = ['Balances', 'Add expense', 'History'] as const;
  const tab = signal<(typeof tabs)[number]>('Balances');
  // panels are hidden, not removed, so a half-typed expense survives a tab switch
  const away = (name: (typeof tabs)[number]) => () => tab() !== name;

  const addExpense = (fields: Omit<Expense, 'id' | 'date'>) =>
    store.change(`groups/${id}/expenses`, 'POST', { ...fields, id: newId(), date: new Date().toISOString() });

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

  const add = ({ description, amount, paidBy }: { description: string; amount: string; paidBy: string }) => {
    addExpense({ description: description.trim(), amount: parseAmount(amount), paidBy, splitWith: splitWith(), payment: false });
    form.reset();
    form.fields.paidBy.set(paidBy);
    tab.set('Balances');
  };

  return html`
    <h1>${name}</h1>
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
    <h2>Add expense</h2>
    <form onsubmit=${form.submit(add)} novalidate>
      <label>Description <input formControl=${form.fields.description} maxlength="100" /></label>
      <p class="error" role="alert">${() => form.error('description')}</p>
      <label>Amount <input formControl=${form.fields.amount} inputmode="decimal" /></label>
      <p class="error" role="alert">${() => form.error('amount')}</p>
      <label>Paid by
        <select formControl=${form.fields.paidBy}>
          ${members.map((m) => html`<option value=${m.id}>${m.name}</option>`)}
        </select>
      </label>
      <fieldset class="chips">
        <legend>Split equally between</legend>
        ${members.map((m) => html`<label class="check"><input type="checkbox" checked=${() => splitWith().includes(m.id)} onchange=${() => toggle(m.id)} /> ${m.name}</label>`)}
      </fieldset>
      <button disabled=${() => !splitWith().length}>Add expense</button>
    </form>
    </section>
    </div>

    <div ?hidden=${away('History')}>
    <section class="card">
    <h2>History</h2>
    ${() => (expenses().length ? null : html`<p class="muted">No expenses yet.</p>`)}
    <ul class="rows">
      ${For(newestFirst, (e) => e.id, (e) => html`<li>
        <span class="grow">${e.payment ? `${nameOf(e.paidBy)} paid ${nameOf(e.splitWith[0])}` : `${e.description}, paid by ${nameOf(e.paidBy)}`}
        <small>${new Date(e.date).toLocaleDateString()}${e.payment ? '' : `, split: ${e.splitWith.map(nameOf).join(', ')}`}</small></span>
        <strong>${format(e.amount)}</strong>
        <button class="ghost danger" aria-label=${`Delete ${e.description} ${format(e.amount)}`}
          onclick=${() => confirm('Delete this entry?') && store.change(`groups/${id}/expenses/${e.id}`, 'DELETE')}>Delete</button>
      </li>`)}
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
    <div>${For(shown, (id) => id, (id) => view(computed(() => find(id)!)))}</div>
    ${() => (shown().length ? null : html`<p>This group isn't on this device yet.</p>`)}
  `;
};
