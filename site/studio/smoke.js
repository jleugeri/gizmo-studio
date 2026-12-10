// A smoke test of this Studio (web/studio.html with its packages), with no dependencies: open
// studio/smoke.html from a server of web/ (`gizmo studio`) in any browser, keep the tab visible,
// and read the results on the left. It runs Studio in an iframe on a throwaway session (`?store=`), so your own
// instances are not touched, and drives it the way a user would: tabs, sidebar panels, the
// built-in and package editors, controls, “Generate from…” and its undo, files, the preview.
//
// `window.smokeResult` is `{ passed, failed, failures }` when it is done (for a headless runner).

import { definePackageInstance, initGizmos, loadWasmFromBlobs } from '../gizmo-host.js';
import { parseTar } from './tar.js';

const log = document.getElementById('log');
const frame = document.getElementById('studio');
const STORE = `smoke-${Date.now()}`;
const results = [];

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const line = (cls, text) => log.append(Object.assign(document.createElement('div'), { className: cls, textContent: text }));

let doc;
const $$ = (sel) => [...doc.querySelectorAll(sel)];
const text = (sel) => doc.querySelector(sel)?.textContent.trim() ?? '';
const button = (label, within = doc) => [...within.querySelectorAll('button')].find((b) => b.textContent.trim() === label);
const tabs = () => $$('#tabs button').map((b) => b.textContent);
// A sidebar box's name: an editor panel's title, else its header.
const visibleSide = () => $$('#side > section').filter((b) => !b.hidden).map((b) => b.title || b.getAttribute('aria-label') || b.querySelector('header')?.textContent.trim() || '');

/** Wait until `cond()` is truthy (polling), or fail after `ms`. */
async function until(cond, ms = 6000, what = 'condition') {
  const end = performance.now() + ms;
  for (;;) {
    let v;
    try {
      v = cond();
    } catch {}
    if (v) return v;
    if (performance.now() > end) {
      // What the page says, to tell why (the status line, the pane's own message).
      const said = [doc.getElementById('status')?.textContent, doc.querySelector('#pane .gizmo-fallback-note, #pane .ps-note')?.textContent]
        .filter(Boolean).join(' / ').trim().slice(0, 300);
      throw new Error(`timed out waiting for ${what}${said ? ` (page: ${said})` : ''}`);
    }
    await wait(100);
  }
}

async function check(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
    line('pass', `✓ ${name}`);
  } catch (e) {
    // A hidden tab gets no animation frames: Studio and its figures stand still.
    const why = `${e.message || e}${document.hidden ? ' (this tab was hidden, which pauses the page: keep it visible)' : ''}`;
    results.push({ name, ok: false, error: why });
    line('fail', `✗ ${name}: ${why}`);
  }
}
const expect = (cond, msg) => {
  if (!cond) throw new Error(msg);
};

async function openTab(label) {
  const b = await until(() => $$('#tabs button').find((x) => x.textContent === label), 6000, `tab ${label}`);
  b.click();
  await wait(400);
}

/** The gizmo menu's card of gizmo `id`. */
async function gizmoCard(id) {
  doc.getElementById('btnGizmo').click();
  return until(() => $$('dialog[open] .ps-gizmo-card').find((c) => c.textContent.includes(`${id}@`)), 4000, `gizmo ${id} in the menu`);
}

/** A new instance `slug` of gizmo `id`, from the gizmo menu (which also shows its description). */
/** A new instance of gizmo `id`, from its example unless `empty`. */
async function newInstance(id, slug, { empty = false } = {}) {
  const card = await gizmoCard(id);
  expect(card.querySelector('.ps-gizmo-desc')?.textContent, `gizmo ${id} has no description`);
  button('New instance…', card).click();
  const d = await until(() => doc.getElementById('newDialog').open && doc.getElementById('newDialog'), 6000, 'the new-instance dialog');
  d.querySelector('#newSlug').value = slug;
  d.querySelector(empty ? '#newEmpty' : '#newExample').checked = true;
  [...d.querySelectorAll('button')].pop().click();
  await until(() => doc.querySelector('#instances button.on')?.firstChild?.textContent === slug, 8000, `instance ${slug}`);
  await wait(800);
}

/** Pick `label` (its start) in the block menu of the main panel; waits for it to be offered. */
async function blockMenu(label) {
  const pick = await until(() => {
    const m = doc.querySelector('#pane .ps-block-menu');
    const o = m && [...m.options].find((x) => x.text.startsWith(label));
    return o && [m, o];
  }, 6000, `“${label}” in the block menu`);
  pick[0].value = pick[1].value;
  pick[0].dispatchEvent(new Event('change'));
}

async function run() {
  if (document.hidden) {
    line('info', 'Waiting for this tab to be visible (a hidden tab pauses the page)…');
    await new Promise((r) => document.addEventListener('visibilitychange', () => !document.hidden && r(), { once: false }));
  }
  frame.src = `../studio.html?store=${STORE}`;
  await new Promise((r) => frame.addEventListener('load', r, { once: true }));
  doc = frame.contentDocument;
  frame.contentWindow.confirm = () => true;

  await check('Studio starts empty: no instances, and the pane offers a new one', async () => {
    await until(() => button('New instance…', doc.getElementById('pane')), 15000, 'Studio to start');
    const chips = $$('#instances button').filter((b) => !/New instance/.test(b.textContent));
    expect(!chips.length, `instances: ${chips.map((b) => b.textContent).join(',')}`);
  });

  await check('an empty state machine opens with its missing drawing reported', async () => {
    await newInstance('fsm', 'smoke-empty', { empty: true });
    expect(tabs().some((t) => t.startsWith('State machine')), `tabs are ${tabs().join(' | ')}`);
    await until(() => /problem/.test(text('#status')), 6000, 'the missing drawing to be reported');
  });

  await check('state machine: a new instance is the traffic light, with Drawing | State machine | Preview', async () => {
    await newInstance('fsm', 'smoke-light');
    expect(tabs().join(' | ') === 'Drawing | State machine | Preview', `tabs are ${tabs().join(' | ')}`);
    await openTab('Drawing');
    const ids = await until(() => $$('#pane svg [id]').map((e) => e.id).filter((id) => /-on$|^walk$|^wait$/.test(id)), 6000, 'the drawing');
    expect(ids.includes('red-on') && ids.includes('walk'), `drawing ids: ${ids.join(',')}`);
  });

  await check('the state graph is drawn by the package, and a click on a state selects it', async () => {
    await openTab('State machine');
    const nodes = await until(() => { const n = $$('#pane .studio-fsm-svg [data-state]'); return n.length >= 2 && n; }, 6000, 'the graph');
    const other = nodes.find((n) => !n.classList.contains('live'));
    other.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    const id = other.dataset.state;
    await until(() => doc.querySelector(`#pane .studio-fsm-svg [data-state="${id}"]`)?.classList.contains('live'), 3000, `state ${id} selected`);
  });

  // Pointer events at the centre of an element (or offset from it).
  const centre = (e) => { const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; };
  const pointer = (type, target, { x, y }) =>
    target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, pointerId: 7, clientX: x, clientY: y }));
  const node = (id) => doc.querySelector(`#pane .studio-fsm-svg [data-state="${id}"]`);

  await check('state machine: drag a state to move it; drag its handle onto a state to add a transition', async () => {
    await openTab('State machine');
    await until(() => node('go'), 6000, 'the graph');
    const x0 = Number(node('go').dataset.x);
    const p = centre(node('go').querySelector('rect'));
    pointer('pointerdown', node('go'), p);
    pointer('pointermove', node('go'), { x: p.x + 30, y: p.y });
    pointer('pointerup', node('go'), { x: p.x + 30, y: p.y });
    await until(() => Math.abs(Number(node('go')?.dataset.x) - (x0 + 30)) < 3, 3000, 'go moved by 30');

    const count = $$('#pane .studio-fsm-svg [data-transition]').length;
    const from = node('walk');
    pointer('pointermove', from.querySelector('rect'), centre(from.querySelector('rect')));
    const handle = await until(() => doc.querySelector('#pane .studio-fsm-svg .fsm-handle'), 3000, 'the handle');
    const h = centre(handle);
    pointer('pointerdown', handle, h);
    const to = centre(node('go').querySelector('rect'));
    pointer('pointermove', handle, to);
    pointer('pointerup', handle, to);
    await until(() => $$('#pane .studio-fsm-svg [data-transition]').length === count + 1, 3000, 'a new transition');
    await until(() => visibleSide().includes('Transition'), 3000, 'the Transition panel');
  });

  await check('a transition’s condition is built from drop-downs and shows on its arrow', async () => {
    const panel = () => $$('#side > section').find((b) => b.title === 'Transition');
    button('+ Condition', panel()).click();
    const op = await until(() => panel().querySelector('.studio-cond-op'), 3000, 'the condition');
    await until(() => $$('#pane .fsm-tr.sel .fsm-edge-label').some((t) => /\[0 = 0\]/.test(t.textContent)), 3000, 'the condition on the arrow');
    op.value = 'not';
    op.dispatchEvent(new Event('change', { bubbles: true }));
    await until(() => $$('#pane .fsm-tr.sel .fsm-edge-label').some((t) => /\[¬0\]/.test(t.textContent)), 3000, '¬ on the arrow');
    const kind = panel().querySelector('.studio-cond-kind');
    kind.value = 'sub';
    kind.dispatchEvent(new Event('change', { bubbles: true }));
    await until(() => panel().querySelectorAll('.studio-cond-op').length === 2, 3000, 'a nested condition');
  });

  await check('memory: what the selected state does to a memory, with a faint line to it', async () => {
    button('+ Memory', doc.getElementById('pane')).click();
    const row = () => doc.querySelector('#pane .studio-mem-row[data-var]');
    await until(row, 3000, 'a memory row');
    node('slow').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    const op = await until(() => node('slow')?.classList.contains('live') && row().querySelector('select'), 3000, 'the state column');
    op.value = '+=';
    op.dispatchEvent(new Event('change', { bubbles: true }));
    await until(() => row()?.classList.contains('set'), 3000, 'the memory set by the state');
    await until(() => doc.querySelector('#pane .studio-fsm-links path'), 3000, 'the faint line');
  });

  await check('the sidebar follows the open tab', async () => {
    await openTab('Drawing');
    const drawing = visibleSide().join(',');
    await openTab('State machine');
    const machine = visibleSide().join(',');
    await openTab('Preview');
    const preview = visibleSide().join(',');
    expect(/Keys/.test(drawing) && !/Machine/.test(drawing), `Drawing shows ${drawing}`);
    expect(/Machine/.test(machine) && !/Keys/.test(machine), `State machine shows ${machine}`);
    expect(/Controls/.test(preview) && !/Machine|Keys/.test(preview), `Preview shows ${preview}`);
  });

  await check('the block menu: the drawing is held here, Load SVG… comes from its editor', async () => {
    await openTab('Drawing');
    const m = await until(() => doc.querySelector('#pane .ps-block-menu'), 4000, 'the block menu');
    expect(m.selectedOptions[0].text.endsWith('Held here'), `menu label: ${m.selectedOptions[0].text}`);
    await until(() => [...m.options].some((o) => o.text === 'Load SVG…'), 4000, 'Load SVG… in the block menu');
    expect(!/@\d/.test(doc.querySelector('main').innerText), 'an internal type name shows');
  });

  await check('keys: a key’s slider shows it on the drawing; its 👁 hides it again', async () => {
    await openTab('Drawing');
    const key = await until(() => doc.querySelector('[data-key="walk"]'), 4000, 'the walk key');
    const lit = () => Number(doc.querySelector('#pane .ks-svg svg [id="walk"]')?.getAttribute('opacity'));
    const slider = key.querySelector('.ks-slider input');
    slider.value = slider.max;
    slider.dispatchEvent(new Event('input'));
    await until(() => lit() === 1, 3000, 'WALK lit by the slider');
    doc.querySelector('[data-key="walk"] .ks-eye').click();
    await until(() => lit() !== 1, 3000, 'WALK off again');
    expect(!doc.querySelector('[data-key="walk"] textarea'), 'a stop still shows JSON');
  });

  await check('state machine: + Row in a state’s Set says when every picture key is set', async () => {
    await openTab('State machine');
    node('go').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    const box = () => $$('#side > section').find((b) => b.title === 'State');
    const sets = () => [...box().querySelector('.studio-table').querySelectorAll('select')].filter((_, k) => k % 2 === 0).map((x) => x.value);
    const before = await until(() => box() && !box().hidden && sets(), 4000, 'the State panel');
    // The traffic light's states set every key: nothing left to add, and it says so.
    button('+ Row', box()).click();
    await until(() => /every picture key/.test(text('#pane .studio-status')), 3000, 'the “nothing left” message');
    expect(sets().length === before.length, 'a row was added anyway');
  });

  await check('the preview runs: Press to cross leads to Walk', async () => {
    await openTab('Preview');
    const cross = await until(() => button('Press to cross', doc.getElementById('pane')), 6000, 'the Press to cross button');
    cross.click();
    await until(() => /walk/i.test(text('#pane .gizmo-nav-caption')), 6000, 'the Walk state (timers in the page)');
  });

  await check('controls: hiding one changes the bar, Use defaults restores it', async () => {
    await openTab('Preview');
    const row = await until(() => $$('.ct-row').find((r) => r.title.includes('`request`')), 4000, 'the request row');
    const tick = row.querySelector('input[type=checkbox]');
    tick.checked = false;
    tick.dispatchEvent(new Event('change'));
    await until(() => !button('Press to cross', doc.getElementById('pane')), 6000, 'the button to go');
    button('Use defaults').click();
    await until(() => button('Press to cross', doc.getElementById('pane')), 6000, 'the button to come back');
  });

  await check('export: the .tar runs as a page would run it, with a renamed button', async () => {
    // Rename Reset in the controls, then export.
    await openTab('Preview');
    const row = await until(() => $$('.ct-row').find((r) => r.title.includes('`reset`')), 4000, 'the reset row');
    const label = row.querySelector('input[type=text]');
    label.value = 'Start over';
    label.dispatchEvent(new Event('change'));
    await until(() => button('Start over', doc.getElementById('pane')), 6000, 'the renamed button in Preview');
    const win = frame.contentWindow;
    let blob = null;
    const make = win.URL.createObjectURL;
    const click = win.HTMLAnchorElement.prototype.click;
    win.URL.createObjectURL = (b) => ((blob = b), make.call(win.URL, b));
    win.HTMLAnchorElement.prototype.click = function () {
      if (!this.download) click.call(this);
    };
    try {
      $$('header button').find((b) => /Download/.test(b.textContent)).click();
      await until(() => blob, 8000, 'the export');
    } finally {
      win.URL.createObjectURL = make;
      win.HTMLAnchorElement.prototype.click = click;
    }
    const files = parseTar(await blob.arrayBuffer());
    const names = [...files.keys()];
    const dir = 'instances/smoke-light/';
    for (const want of ['index.html', 'gizmo-host.js', 'gizmo.css', 'packages/fsm/package.js', `${dir}instance.json`, `${dir}generated/views/schema/view.svg`]) {
      expect(files.has(want), `no ${want} in the export`);
    }
    const js = names.find((n) => /^modules\/[^/]+\/[^/]+\.js$/.test(n));
    const wasm = names.find((n) => /^modules\/.+_bg\.wasm$/.test(n));
    expect(js && wasm, 'no module in the export');
    // As the published page: the exported module and the instance's generated files.
    const dec = new TextDecoder();
    await loadWasmFromBlobs('upload://smoke-export', dec.decode(files.get(js)), files.get(wasm));
    const fig = document.createElement('figure');
    fig.id = 'exported';
    log.append(fig);
    const gen = (p) => files.get(`${dir}generated/${p}`);
    await definePackageInstance(fig, {
      module: 'upload://smoke-export',
      doc: JSON.parse(dec.decode(files.get(`${dir}instance.json`))),
      assets: new Map(),
      file: async (p) => URL.createObjectURL(new Blob([gen(p)], { type: p.endsWith('.svg') ? 'image/svg+xml' : 'application/json' })),
      text: async (p) => dec.decode(gen(p)),
    });
    await initGizmos(fig);
    const btn = (t) => [...fig.querySelectorAll('button')].find((b) => b.textContent === t);
    // The runtime runs only what is on screen; the drawing lives in its view's shadow root.
    fig.scrollIntoView();
    const drawn = (id) => fig.querySelector('[data-view-kind=svg]')?.shadowRoot?.querySelector(id);
    await until(() => drawn('#red-on'), 8000, 'the exported drawing');
    expect(btn('Start over'), `exported buttons: ${[...fig.querySelectorAll('button')].map((b) => b.textContent).join(', ')}`);
    btn('Press to cross').click();
    await until(() => /walk/i.test(fig.querySelector('.gizmo-nav-caption')?.textContent || ''), 6000, 'Walk in the exported figure');
    await until(() => Number(drawn('#walk')?.getAttribute('opacity')) > 0.5, 3000, 'the WALK sign to light up');
  });

  await check('Generate from… makes the schematic, schem’s editor shows it, and Hold the earlier one again undoes it', async () => {
    await openTab('Drawing');
    await blockMenu('Generate from');
    await until(() => tabs().some((t) => /Schematic/.test(t)), 6000, 'the schematic tab');
    await openTab('Schematic');
    await until(() => doc.querySelector('#pane svg'), 8000, 'the schematic canvas');
    expect(visibleSide().length >= 4, `sidebar: ${visibleSide().join(',')}`);
    await openTab('Drawing');
    await blockMenu('Hold the earlier one again');
    await until(() => !tabs().some((t) => /Schematic/.test(t)), 6000, 'the schematic tab to go');
    expect(text('#status').startsWith('OK'), `status: ${text('#status')}`);
  });

  await check('a note made in schem’s editor is kept in the schematic (for an agent’s get_notes)', async () => {
    await openTab('Drawing');
    await blockMenu('Generate from');
    await until(() => tabs().some((t) => /Schematic/.test(t)), 6000, 'the schematic tab');
    await openTab('Schematic');
    await until(() => doc.querySelector('#pane svg'), 8000, 'the schematic canvas');
    // A note (N) is kept in the schematic, where an agent reads it (schem-gizmo's get_notes).
    doc.getElementById('btnNote').click();
    const svgHost = doc.getElementById('svgHost');
    const r = svgHost.getBoundingClientRect();
    const at = { bubbles: true, button: 0, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
    svgHost.dispatchEvent(new PointerEvent('pointerdown', at));
    await until(() => !doc.getElementById('noteModal').classList.contains('hidden'), 4000, 'the note box');
    doc.getElementById('noteText').value = 'smoke note';
    doc.getElementById('btnNoteSave').click();
    await until(() => [...doc.querySelectorAll('.note-row')].some((n) => n.textContent.includes('smoke note')), 6000, 'the note in the schematic');
  });

  await check('dpc’s network editor (a package editor) shows the network and its neuron, drawn by the package', async () => {
    await newInstance('dpc-svg', 'smoke-network');
    await openTab('Network');
    const sections = await until(() => $$('#pane summary').map((s) => s.textContent), 6000, 'the network editor');
    expect(sections.some((s) => s.startsWith('Inputs')) && sections.some((s) => s.startsWith('Synapses')), `sections: ${sections.join(',')}`);
    await until(() => doc.querySelector('#pane .dpc-net-neuron svg #n0-body'), 6000, 'the neuron in the editor');
    // The figure's drawing is the same, made from the network (dpc/neuron@1).
    await openTab('Preview');
    // (Views draw in shadow roots.)
    const inFigure = () => $$('#pane .gizmo *').some((e) => e.shadowRoot?.querySelector('#n0-body'));
    await until(inFigure, 8000, 'the neuron in the figure');
  });

  await check('files: a recording is added in its field and deleted again; form labels are words', async () => {
    await newInstance('trace-player', 'smoke-trace');
    await openTab('Trace');
    await blockMenu('Generate from');
    const input = await until(() => doc.querySelector('#side input[type=file]'), 6000, 'the file field');
    const importBox = $$('#side > section').find((b) => /Import/.test(b.querySelector('header')?.textContent || ''));
    if (importBox && button('Set it', importBox)) {
      button('Set it', importBox).click();
      await wait(800);
      const box = $$('#side > section').find((b) => /Import/.test(b.querySelector('header')?.textContent || ''));
      const labels = [...box.querySelectorAll('.pf-field > label')].map((l) => l.textContent);
      expect(labels.includes('Samples per channel') && !labels.some((l) => l.includes('_')), `import labels: ${labels.join(', ')}`);
      button('Unset', box).click();
      await wait(800);
    }
    const dt = new DataTransfer();
    dt.items.add(new File(['t,v\n0,1\n1,2\n'], 'smoke.csv', { type: 'text/csv' }));
    input.files = dt.files;
    input.dispatchEvent(new Event('change'));
    await until(() => text('#status').startsWith('OK'), 6000, 'the recording to import');
    (await until(() => button('Delete file', doc.getElementById('side')), 4000, 'Delete file')).click();
    await until(() => /missing/.test(doc.querySelector('.ps-problems')?.textContent || ''), 6000, 'the recording to be gone');
  });

  // Served on a folder (`gizmo studio <folder>`): Studio works on its instances, live.
  const served = await fetch('../api/workspace').then((r) => (r.ok ? r.json() : null), () => null);
  if (served?.instances.length) {
    const first = served.instances[0];
    frame.src = `../studio.html?store=${STORE}&workspace=1&instance=${first.slug}`;
    await new Promise((r) => frame.addEventListener('load', r, { once: true }));
    doc = frame.contentDocument;
    await check('on a folder: Studio shows its instance, and a change made elsewhere comes in', async () => {
      await until(() => doc.querySelector('#instances button.on')?.firstChild?.textContent === first.slug, 8000, `instance ${first.slug}`);
      const caption = `Changed elsewhere ${Date.now()}`;
      const put = await fetch(`../api/workspace/instance?slug=${first.slug}`, { method: 'PUT', body: JSON.stringify({ doc: { ...first.doc, caption }, assets: first.assets }) });
      expect(put.ok, `PUT: ${put.status}`);
      await until(() => doc.querySelector('#pane')?.textContent.includes(caption), 8000, 'the caption to change in the preview');
    });
    await check('on a folder: a new instance made in Studio is saved to the folder', async () => {
      const id = first.doc.gizmo.split('@')[0];
      await newInstance(id, 'from-the-page');
      await wait(1500);
      const now = await (await fetch('../api/workspace')).json();
      expect(now.instances.some((x) => x.slug === 'from-the-page'), `instances: ${now.instances.map((x) => x.slug).join(', ')}`);
    });
  }

  // Clean up: the throwaway session's database.
  frame.src = 'about:blank';
  await wait(300);
  indexedDB.deleteDatabase(`gizmo-package-studio:${STORE}`);

  const failed = results.filter((r) => !r.ok);
  document.getElementById('summary').className = failed.length ? 'fail' : 'pass';
  document.getElementById('summary').textContent = `${results.length - failed.length} passed, ${failed.length} failed`;
  window.smokeResult = { passed: results.length - failed.length, failed: failed.length, failures: failed };
}

run().catch((e) => {
  line('fail', `the test itself failed: ${e.message || e}`);
  window.smokeResult = { passed: 0, failed: 1, failures: [{ name: 'run', error: String(e) }] };
});
