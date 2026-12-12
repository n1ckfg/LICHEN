// A text field standing in for a Seed button, opened by a right-click on it
// (the node graph's buttons, and WetPaint's and InkMarkers' panels). Enter
// applies the seed typed or pasted into it and puts the button back. Escape,
// or a click anywhere else, puts the button back without applying anything.
//
// It keeps every key to itself, so the browser's own select all, copy and
// paste (Cmd on a Mac, Ctrl elsewhere) work on its text. p5 listens for keys
// on window, where Cmd/Ctrl-A would select every node and Delete delete one.

// A seed is hex digits. Returns it lowercased, or null if the text isn't one.
export function cleanSeed(text) {
  const s = text.trim().toLowerCase();
  return /^[0-9a-f]+$/.test(s) ? s : null;
}

// The field, filled with value and not yet in the page. apply(seed) runs on
// Enter with a valid seed; close() runs once, however it closes, before apply.
// clean(text) reads the text, returning what apply gets or null when it isn't
// valid; it is cleanSeed unless a button takes something else, as Color's Hex
// takes a web colour. To close it from outside, call its cancel().
export function seedField(value, { apply, close, clean = cleanSeed }) {
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'seed-field';
  input.value = value;
  input.spellcheck = false;
  input.autocomplete = 'off';

  let open = true;
  const finish = () => {
    if (!open) return;
    open = false;
    input.remove();
    close();
  };

  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') {
      e.preventDefault();
      const seed = clean(input.value);
      // Not a seed: say so, and leave the field open to fix it
      if (!seed) { input.classList.add('invalid'); return; }
      finish();
      apply(seed);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      finish();
    }
  });
  input.addEventListener('keyup', (e) => e.stopPropagation());
  input.addEventListener('input', () => input.classList.remove('invalid'));
  input.addEventListener('blur', finish);
  // p5 also listens for the mouse on window, where a click in the field would
  // land on whatever the canvas has under it
  for (const type of ['mousedown', 'mouseup', 'click', 'dblclick', 'wheel', 'contextmenu']) {
    input.addEventListener(type, (e) => e.stopPropagation());
  }

  // Opens with the whole seed selected, ready to copy or to paste over
  input.focusAll = () => { input.focus(); input.select(); };
  // Closes it without applying anything. Removing the field any other way
  // blurs it in the middle of the removal, and the blur's own removal throws.
  input.cancel = finish;
  return input;
}
