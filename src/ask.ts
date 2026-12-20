function open(label: string, content: string) {
  const dialog = document.createElement('dialog');
  dialog.className = 'card';
  dialog.innerHTML = `<form method="dialog">${content}</form>`;
  dialog.setAttribute('aria-label', label);
  document.body.append(dialog);
  const answer = new Promise<string>((resolve) =>
    dialog.addEventListener('close', () => {
      dialog.remove();
      resolve(dialog.returnValue);
    }),
  );
  return { dialog, answer };
}

/** A yes/no question in an HTML dialog. Escape and Cancel both answer no. */
export async function ask(question: string, action = 'Delete'): Promise<boolean> {
  const { dialog, answer } = open(question, '<p></p><div class="actions"><button class="ghost" value="">Cancel</button><button class="ghost danger" value="yes"></button></div>');
  // textContent, not innerHTML: the question contains names people typed
  dialog.querySelector('p')!.textContent = question;
  dialog.querySelector('[value=yes]')!.textContent = action;
  dialog.showModal();
  return (await answer) === 'yes';
}

/** Asks for a line of text. Null when cancelled. */
export async function askText(label: string, current = '', check = (_value: string) => ''): Promise<string | null> {
  // Cancel is type="button" so that Enter in the field saves
  const { dialog, answer } = open(label, '<label><span></span><input required maxlength="100" pattern=".*\\S.*" /></label><div class="actions"><button type="button" class="ghost">Cancel</button><button class="ghost" value="yes">Save</button></div>');
  const input = dialog.querySelector('input')!;
  dialog.querySelector('span')!.textContent = label;
  dialog.querySelector('button')!.onclick = () => dialog.close();
  input.value = current;
  // a message from check() blocks Save and is shown by the browser
  input.oninput = () => input.setCustomValidity(check(input.value.trim()));
  dialog.showModal();
  input.select();
  return (await answer) === 'yes' ? input.value.trim() : null;
}
