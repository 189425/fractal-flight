/** Replaces the view with an explanation when nothing can be drawn. */
export function showMessage(parent: HTMLElement, title: string, detail: string): void {
  parent.querySelector('.message')?.remove();
  const box = document.createElement('div');
  box.className = 'message';
  box.setAttribute('role', 'alert');
  const heading = document.createElement('h1');
  heading.textContent = title;
  const text = document.createElement('p');
  text.textContent = detail;
  const again = document.createElement('button');
  again.type = 'button';
  again.textContent = 'Try again';
  again.addEventListener('click', () => location.reload());
  box.append(heading, text, again);
  parent.append(box);
}
