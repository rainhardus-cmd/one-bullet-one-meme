// DudeBomb, who hosts the vote: awake or asleep, with one line to say.
export function host(line, asleep = false) {
  document.getElementById('say').textContent = line;
  document.getElementById('host').src = asleep ? './dudebomb-asleep.svg' : './dudebomb.svg';
}
