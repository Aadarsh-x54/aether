// A small target app for the demo and the self-test. Every interaction is recorded in
// window.__log so the self-test can verify exactly what happened.

type Ev = { type: string; id: string; value?: string; t: number };
const log: Ev[] = [];
(window as unknown as { __log: Ev[] }).__log = log;
const rec = (type: string, id: string, value?: string) => log.push({ type, id, value, t: Date.now() });

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const list = $<HTMLUListElement>('list');
const samples = [
  'Groceries', 'Book flights', 'Quarterly review', 'Gift ideas', 'Call the plumber', 'Reading list', 'Gym schedule',
  'Recipe: risotto', 'Weekend plans', 'Car service', 'Podcast notes', 'Garden', 'Birthday — Ana', 'Passwords? (no!)',
  'Tax documents', 'Movie night', 'Interview prep', 'Budget 2027', 'Bike repair', 'Learn Spanish', 'Paint colours',
  'Holiday cards', 'Library returns', 'Board game night', 'Dentist', 'Ideas', 'Running route', 'Wine to try', 'Insurance', 'Misc',
];
for (const s of samples) {
  const li = document.createElement('li');
  li.textContent = s;
  list.appendChild(li);
}
$('count').textContent = String(samples.length);

$('newNote').addEventListener('click', () => {
  rec('click', 'newNote');
  $('empty').hidden = true;
  $('editor').hidden = false;
});
$('save').addEventListener('click', () => {
  rec('click', 'save');
  const title = $<HTMLInputElement>('title').value.trim() || 'Untitled';
  const li = document.createElement('li');
  li.textContent = title;
  li.className = 'new';
  list.prepend(li);
  $('listBox').scrollTop = 0;
  $('count').textContent = String(list.children.length);
  const toast = $('toast');
  toast.textContent = `Saved “${title}”`;
  toast.classList.add('show');
  setTimeout(() => toast.classList.remove('show'), 2500);
});
const pr = $<HTMLInputElement>('priority');
pr.addEventListener('input', () => ($('priorityVal').textContent = pr.value));
pr.addEventListener('change', () => rec('change', 'priority', pr.value));
for (const id of ['title', 'body']) $(id).addEventListener('input', (e) => rec('input', id, (e.target as HTMLInputElement).value));
$('listBox').addEventListener('scroll', () => rec('scroll', 'listBox', String($('listBox').scrollTop)));

const target = $('target');
target.addEventListener('click', () => rec('click', 'target'));
target.addEventListener('dblclick', () => rec('dblclick', 'target'));
target.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  rec('contextmenu', 'target');
});
document.addEventListener('keydown', (e) => rec('keydown', (e.target as HTMLElement).id || 'body', e.key));
