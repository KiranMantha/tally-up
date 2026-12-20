/** A yes/no question in an HTML dialog. Escape and Cancel both answer no. */
export function ask(question: string, action = 'Delete'): Promise<boolean> {
  const dialog = document.createElement('dialog');
  dialog.className = 'card';
  dialog.innerHTML = '<form method="dialog"><p></p><div class="actions"><button class="ghost" value="">Cancel</button><button class="ghost danger" value="yes"></button></div></form>';
  // textContent, not innerHTML: the question contains names people typed
  dialog.querySelector('p')!.textContent = question;
  dialog.querySelector('[value=yes]')!.textContent = action;
  dialog.setAttribute('aria-label', question);
  document.body.append(dialog);
  dialog.showModal();
  return new Promise((resolve) =>
    dialog.addEventListener('close', () => {
      dialog.remove();
      resolve(dialog.returnValue === 'yes');
    }),
  );
}
