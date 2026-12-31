import { computed, createForm, effect, fieldArray, For, html, signal, untracked, type RouteContext } from 'finewire';
import { balances, format, parseAmount, settle, type Expense, type Group } from '../../money';
import { ask, askText } from '../../ask';
import { groups, store } from '../../store';
import { newId } from '../../sync';

// "Thu, 31 Dec" for a local YYYY-MM-DD
const dayLabel = (key: string) => {
  const date = new Date(`${key}T12:00`);
  const weekday = date.toLocaleDateString('en-GB', { weekday: 'short' });
  const rest = date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  return `${weekday}, ${rest}`;
};

// payments and deleted entries are shown but not counted
const dayTotal = (items: Expense[]) => items.filter((e) => !e.payment && !e.deleted).reduce((sum, e) => sum + e.amount, 0);

function view(group: () => Group, leave: () => void) {
  const { id } = group();
  const members = () => group().members; // people can join while the page is open
  const nameOf = (memberId: string) => members().find((m) => m.id === memberId)?.name ?? '?';
  const expenses = () => group().expenses;
  const balance = () => balances(group());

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

  // the date input holds a local YYYY-MM-DD; an entry without one is dated now
  const day = (iso: string) => new Date(iso).toLocaleDateString('sv-SE');
  const addExpense = (fields: Omit<Expense, 'id' | 'date'>, date = '') =>
    store.change(`groups/${id}/expenses`, 'POST', {
      ...fields,
      id: newId(),
      date: date ? new Date(`${date}T12:00`).toISOString() : new Date().toISOString(),
    });
  const saveExpense = (expense: Expense) => store.change(`groups/${id}/expenses/${expense.id}`, 'PUT', expense);
  // the entry being corrected; the same form adds and edits
  const editing = signal<Expense | null>(null);
  const isPayment = () => !!editing()?.payment;

  const onBehalf = signal(''); // paid for one person alone: they owe the payer in full, so there is no split
  let payer = () => ''; // set once the form exists; the split check below needs it
  const form = createForm({
    description: { value: '', validators: [(c) => !!c.value.trim() || 'Enter a description'] },
    amount: {
      value: '',
      validators: [(c) => (parseAmount(c.value) > 0 && parseAmount(c.value) <= 1e11) || 'Enter an amount like 12.50'],
    },
    paidBy: members()[0].id,
    date: '',
    split: fieldArray(
      { id: '', included: true },
      {
        value: members().map((m) => ({ id: m.id })),
        validators: [(c) => !!onBehalf() || c.value.some((r) => r.included && r.id !== payer()) || 'Choose someone other than the payer'],
      },
    ),
  });
  payer = form.fields.paidBy;
  const others = computed(() => members().filter((m) => m.id !== payer()));
  effect(() => void (onBehalf() === payer() && onBehalf.set('')));
  // someone who joins while the page is open needs a row; they are left out of an entry being edited
  effect(() => {
    const all = members();
    untracked(() => {
      const have = new Set(form.fields.split.rows().map((r) => r.fields.id()));
      for (const m of all) if (!have.has(m.id)) form.fields.split.push({ id: m.id, included: !editing() });
    });
  });

  const addMember = async () => {
    const taken = (name: string) => members().some((m) => m.name.toLowerCase() === name.toLowerCase());
    const name = await askText('New member name', '', (v) => (taken(v) ? 'That name is already in the group' : ''));
    if (name) store.change(`groups/${id}/members`, 'POST', { id: newId(), name });
  };

  // whatever is left undefined goes back to its starting value
  const fill = (e: Expense | null, paidBy = e?.paidBy) => {
    editing.set(e);
    onBehalf.set('');
    const split = members().map((m) => ({ id: m.id, included: e?.splitWith.includes(m.id) ?? true }));
    form.reset({ description: e?.description, amount: e ? format(e.amount) : undefined, paidBy, date: e ? day(e.date) : undefined, split });
    if (e) tab.set('Add expense');
  };

  const submit = ({ description, amount, paidBy, date, split }: ReturnType<typeof form.values>) => {
    const splitWith = onBehalf() ? [onBehalf()] : split.filter((r) => r.included).map((r) => r.id);
    const fields = { description: description.trim(), amount: parseAmount(amount), paidBy, splitWith };
    const old = editing();
    if (old) {
      const { deleted: _, ...kept } = old; // saving must not undo a delete made meanwhile
      saveExpense({ ...kept, ...fields, date: !date || date === day(old.date) ? old.date : new Date(`${date}T12:00`).toISOString() });
      fill(null);
      tab.set('History');
    } else {
      addExpense({ ...fields, payment: false }, date);
      fill(null, paidBy); // the same person often pays next
      tab.set('Balances');
    }
  };

  // one entry per local day, newest day first; entries keep their newest-first order within a day
  const days = computed(() => {
    const byDay = new Map<string, Expense[]>();
    for (const e of [...expenses()].reverse()) byDay.set(day(e.date), [...(byDay.get(day(e.date)) ?? []), e]);
    return [...byDay].sort(([a], [b]) => (a < b ? 1 : a > b ? -1 : 0)).map(([key, items]) => ({ key, items }));
  });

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
      ${For(members, (m) => m.id, (m) => {
        const cents = () => balance().get(m.id) ?? 0;
        return html`<li><span class="grow">${m.name}</span><strong class=${() => (cents() < 0 ? 'owes' : 'gets')}>${() =>
          cents() === 0 ? 'settled up' : `${cents() > 0 ? 'gets back' : 'owes'} ${format(Math.abs(cents()))}`}</strong></li>`;
      })}
    </ul>
    <button type="button" class="ghost" onclick=${addMember}>Add member</button>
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
      <label>Date (optional) <input type="date" formControl=${form.fields.date} /></label>
      <label ?hidden=${isPayment}>Paid by
        <select formControl=${form.fields.paidBy}>
          ${For(members, (m) => m.id, (m) => html`<option value=${m.id}>${m.name}</option>`)}
        </select>
      </label>
      <label ?hidden=${isPayment}>Paid on behalf of
        <select formControl=${onBehalf}>
          <option value="">No one, split between the people below</option>
          ${For(others, (m) => m.id, (m) => html`<option value=${m.id}>${m.name}</option>`)}
        </select>
      </label>
      <fieldset class="chips" ?hidden=${() => isPayment() || !!onBehalf()}>
        <legend>Split equally between</legend>
        ${For(form.fields.split.rows, (row) => row, (row) => html`<label class="check"><input type="checkbox" formControl=${row.fields.included} /> ${nameOf(row.fields.id())}</label>`)}
      </fieldset>
      <p class="error" role="alert">${() => form.error('split')}</p>
      <button>${() => (editing() ? 'Save changes' : 'Add expense')}</button>
      <button type="button" class="ghost" ?hidden=${() => !editing()} onclick=${() => (fill(null), tab.set('History'))}>Cancel</button>
    </form>
    </section>
    </div>

    <div ?hidden=${away('History')}>
    <section class="history">
    ${() => (expenses().length ? null : html`<p class="muted">No expenses yet.</p>`)}
    ${For(days, (d) => d.key, (_d, _i, d) => html`
      <section class="card day">
        <header class="day-head"><span>${() => dayLabel(d().key)}</span><span>${() => format(dayTotal(d().items))}</span></header>
        <ul class="rows">
          ${For(() => d().items, (e) => e.id, (_first, _i, e) => {
            const label = () => `${e().description} ${format(e().amount)}`;
            // computed, so the buttons are only replaced (and lose focus) when this flips
            const deleted = computed(() => !!e().deleted);
            const details = () =>
              deleted() ? html`<small>Deleted, not in the total</small>`
              : e().payment ? html`<small>Payment, not in the total</small>`
              : html`<small>Paid by: ${nameOf(e().paidBy)}</small><small>Split: ${e().splitWith.map(nameOf).join(', ')}</small>`;
            return html`<li class=${() => (deleted() ? 'deleted' : '')}>
            <span class="grow">${() => (e().payment ? `${nameOf(e().paidBy)} paid ${nameOf(e().splitWith[0])}` : e().description)}
            ${details}</span>
            <strong>${() => format(e().amount)}</strong>
            ${() => (deleted()
              ? html`<button type="button" class="ghost" aria-label=${() => `Restore ${label()}`} onclick=${() => saveExpense({ ...e(), deleted: false })}>Restore</button>`
              : html`<button type="button" class="ghost" aria-label=${() => `Edit ${label()}`} onclick=${() => fill(e())}>Edit</button>
                <button type="button" class="ghost danger" aria-label=${() => `Delete ${label()}`}
                  onclick=${async () => (await ask('Delete this entry? You can restore it from History.')) && store.change(`groups/${id}/expenses/${e().id}`, 'DELETE')}>Delete</button>`)}
          </li>`;
          })}
        </ul>
      </section>`)}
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
