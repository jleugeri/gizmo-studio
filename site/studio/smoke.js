// A smoke test of this Studio (web/studio.html with its packages), with no dependencies: open
// studio/smoke.html from a server of web/ (`gizmo studio`) in any browser, keep the tab visible,
// and read the results on the left. It runs Studio in an iframe on a throwaway session (`?store=`), so your own
// instances are not touched, and drives it the way a user would: tabs, sidebar panels, the
// built-in and package editors, controls, “Generate from…” and its undo, files, the preview.
//
// `window.smokeResult` is `{ passed, failed, failures }` when it is done (for a headless runner).

import { definePackageInstance, initGizmos, loadWasmFromBlobs } from '../gizmo-host.js';
import { uploadedPackages } from './packages.js';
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
      if (typeof what === 'function') what = what();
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
  const b = await until(() => $$('#tabs button').find((x) => x.textContent.replace(/\d+$/, '') === label), 6000, `tab ${label}`);
  b.click();
  await wait(400);
}

/** The gizmo menu's card of gizmo `id`. */
async function gizmoCard(id) {
  doc.getElementById('btnGizmo').click();
  return until(() => $$('dialog[open] .ps-gizmo-card').find((c) => c.textContent.includes(`${id}@`)), 4000, `gizmo ${id} in the menu`);
}

/** A new instance `slug` of gizmo `id` (“+ New instance”, which asks for the gizmo and shows
 * its description): from its example `example` (default: its first), from a generator (`from`:
 * the source block), or `empty`. */
async function newInstance(id, slug, { empty = false, example, from } = {}) {
  button('+ New instance', doc.getElementById('instances')).click();
  const d = await until(() => doc.getElementById('newDialog').open && doc.getElementById('newDialog'), 6000, 'the new-instance dialog');
  const type = d.querySelector('#newType');
  type.value = id;
  type.dispatchEvent(new Event('change'));
  expect(type.value === id, `no gizmo ${id} to pick: ${[...type.options].map((o) => o.value).join(', ')}`);
  expect(d.querySelector('#newTypeDesc').textContent, `gizmo ${id} has no description`);
  const start = d.querySelector('#newStart');
  const want = empty ? '' : from ? `from:${from}` : example ? `ex:${example}` : [...start.options].find((o) => o.value.startsWith('ex:'))?.value;
  start.value = want;
  expect(want != null && start.value === want, `no start ${want} for ${id}: ${[...start.options].map((o) => o.value).join(', ')}`);
  d.querySelector('#newSlug').value = slug;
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

  await check('an empty state machine opens with no states, its missing drawing reported; + State adds the first', async () => {
    await newInstance('fsm', 'smoke-empty', { empty: true });
    expect(tabs().some((t) => t.startsWith('State machine')), `tabs are ${tabs().join(' | ')}`);
    await until(() => /problem/.test(text('#status')), 6000, 'the missing drawing to be reported');
    await openTab('State machine');
    await until(() => /No states yet/.test(doc.querySelector('#pane .studio-fsm-hint')?.textContent || ''), 6000, 'no states');
    expect(!doc.querySelector('#pane .studio-fsm-svg [data-state]'), 'a state in the new machine');
    button('+ State', doc.getElementById('pane')).click();
    await until(() => doc.querySelector('#pane .studio-fsm-svg [data-state="s1"]'), 4000, 'the first state');
    // It is where the machine starts (drawn as the initial one).
    await until(() => doc.querySelector('#pane .studio-fsm-svg [data-state="s1"].initial'), 3000, 's1 the initial state');
  });

  await check('state machine: a new instance is the traffic light, with Drawing | State machine | Preview', async () => {
    await newInstance('fsm', 'smoke-light');
    expect(tabs().join(' | ') === 'Drawing | State machine | Preview', `tabs are ${tabs().join(' | ')}`);
    await openTab('Drawing');
    const ids = await until(() => $$('#pane svg [id]').map((e) => e.id).filter((id) => /-on$|^walk$|^wait$/.test(id)), 6000, 'the drawing');
    expect(ids.includes('red-on') && ids.includes('walk'), `drawing ids: ${ids.join(',')}`);
  });

  // Pointer events at the centre of an element (or offset from it).
  const centre = (e) => { const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; };
  const pointer = (type, target, { x, y }) =>
    target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, pointerId: 7, clientX: x, clientY: y }));

  await check('the state graph is drawn by the package, and a click on a state selects it', async () => {
    await openTab('State machine');
    const nodes = await until(() => { const n = $$('#pane .studio-fsm-svg [data-state]'); return n.length >= 2 && n; }, 6000, 'the graph');
    // As a browser sends a real click: the press captures the pointer on the graph's box, so the
    // click lands on the box, not on the state.
    const other = nodes.find((n) => !n.classList.contains('live'));
    const box = other.closest('.studio-fsm-graph');
    const at = centre(other.querySelector('rect'));
    pointer('pointerdown', other, at);
    pointer('pointerup', other, at);
    box.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: at.x, clientY: at.y }));
    const id = other.dataset.state;
    await until(() => doc.querySelector(`#pane .studio-fsm-svg [data-state="${id}"]`)?.classList.contains('live'), 3000, `state ${id} selected`);
  });

  const node = (id) => doc.querySelector(`#pane .studio-fsm-svg [data-state="${id}"]`);

  await check('state machine: drag a state to move it; drag its handle onto a state to add a transition', async () => {
    await openTab('State machine');
    await until(() => node('go'), 6000, 'the graph');
    const x0 = Number(node('go').dataset.x);
    // The graph is zoomed to fit the editor: 30 px on screen is 30 / scale in the drawing.
    const r = node('go').querySelector('rect');
    const scale = r.getBoundingClientRect().width / Number(r.getAttribute('width'));
    const p = centre(node('go').querySelector('rect'));
    pointer('pointerdown', node('go'), p);
    pointer('pointermove', node('go'), { x: p.x + 30, y: p.y });
    pointer('pointerup', node('go'), { x: p.x + 30, y: p.y });
    await until(() => Math.abs(Number(node('go')?.dataset.x) - (x0 + 30 / scale)) < 3, 3000, 'go moved by 30 px');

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

  await check('the graph pans (drag the background) and zooms (its buttons); the memory floats over it', async () => {
    const world = doc.querySelector('#pane .studio-fsm-world');
    const pct = doc.querySelector('#pane .studio-zoom-pct');
    const before = pct.textContent;
    button('+', doc.querySelector('#pane .studio-fsm-zoom')).click();
    await until(() => pct.textContent !== before, 2000, 'the zoom to change');
    const t0 = world.style.transform;
    const box = doc.querySelector('#pane .studio-fsm-graph');
    const b = box.getBoundingClientRect();
    // Somewhere empty: a corner of the graph's box, away from the floating panels.
    const p = { x: b.right - 60, y: b.top + 80 };
    pointer('pointerdown', box, p);
    pointer('pointermove', box, { x: p.x - 40, y: p.y + 20 });
    pointer('pointerup', box, { x: p.x - 40, y: p.y + 20 });
    expect(world.style.transform !== t0, 'the graph did not pan');
    pct.click(); // fit again
    const mem = doc.querySelector('#pane .studio-mem');
    expect(getComputedStyle(mem).position === 'absolute' && mem.getBoundingClientRect().width < b.width * 0.6, `the memory panel is not a small overlay: ${getComputedStyle(mem).position}, ${mem.getBoundingClientRect().width} of ${b.width} px`);
  });

  await check('a transition’s condition is built from drop-downs and shows on its arrow', async () => {
    const panel = () => $$('#side > section').find((b) => b.title === 'Transition');
    button('+ Condition', panel()).click();
    const op = await until(() => panel().querySelector('.studio-cond-op'), 3000, 'the condition');
    // A fresh condition compares the first memory (the traffic light's crossings) with 0.
    await until(() => /\[crossings > 0\]/.test(doc.querySelector('#pane .fsm-tr.sel title')?.textContent), 3000, 'the condition on the arrow');
    op.value = 'not';
    op.dispatchEvent(new Event('change', { bubbles: true }));
    await until(() => /\[¬crossings\]/.test(doc.querySelector('#pane .fsm-tr.sel title')?.textContent), 3000, '¬ on the arrow');
    const kind = panel().querySelector('.studio-cond-kind');
    kind.value = 'sub';
    kind.dispatchEvent(new Event('change', { bubbles: true }));
    await until(() => panel().querySelectorAll('.studio-cond-op').length === 2, 3000, 'a nested condition');
  });

  await check('memory: what the selected state does to a memory, with a faint line to it', async () => {
    doc.querySelector('#pane .studio-mem-hdr button[title="A new memory"]').click();
    // (The drawing's keys come first, as predefined memories; the new one is an own memory.)
    expect(doc.querySelector('#pane .studio-mem-row.studio-mem-key'), 'the drawing’s keys in the memory panel');
    const base = doc.querySelector('#pane .studio-mem-row.studio-mem-key .studio-hint')?.textContent;
    expect(Number.isFinite(Number(base)), `a key’s start shows its base value (got “${base}”)`);
    const row = () => doc.querySelector('#pane .studio-mem-row[data-var]:not(.studio-mem-key)');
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

  await check('keyframe editor: gradient stop bar, typed controls, element property picker, and copy stop', async () => {
    await openTab('Drawing');
    const walk = await until(() => doc.querySelector('[data-key="walk"]'), 4000, 'walk key');
    expect(walk.querySelector('.ks-grad-bar') && walk.querySelectorAll('.ks-stop-handle').length >= 2, 'gradient bar and stop handles');
    walk.querySelector('.ks-stop-handle').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
    walk.querySelector('.ks-stop-handle').dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0 }));
    const insp = await until(() => doc.querySelector('[data-key="walk"] .ks-stop-inspector'), 3000, 'active stop inspector');
    expect(insp.querySelector('.ks-prop-ctrl input[type="range"]'), 'typed opacity slider');
    const copySel = insp.querySelector('.ks-stop-head select');
    copySel.value = '__new__';
    copySel.dispatchEvent(new Event('change'));
    const copyKey = await until(() => doc.querySelector('[data-key="walk_copy"]'), 3000, 'copied key');
    expect(copyKey, 'walk_copy created');
    // Click #red-on on the drawing and pick `fill` to seed a colour picker on walk_copy.
    const redEl = await until(() => doc.querySelector('#pane .ks-svg svg [id="red-on"]'), 3000, '#red-on in SVG');
    redEl.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
    redEl.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0 }));
    const pickFill = await until(() => doc.querySelector('#side [data-pick-attr="fill"]'), 3000, '+ fill picker');
    pickFill.click();
    await until(() => doc.querySelector('[data-key="walk_copy"] input[type="color"]'), 3000, 'colour picker added');
    // Clean up walk_copy and deselect so smoke-light stays untouched.
    doc.querySelector('[data-key="walk_copy"] button[title="Remove this key"]').click();
    await until(() => !doc.querySelector('[data-key="walk_copy"]'), 3000, 'walk_copy removed');
    doc.querySelector('#side .ks-close')?.click();
  });

  await check('state machine: a state’s Sets table holds keys and memories; + Row offers a memory once every key is set', async () => {
    await openTab('State machine');
    node('go').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    const box = () => $$('#side > section').find((b) => b.title === 'State');
    const sets = () => [...box().querySelector('.studio-table').querySelectorAll('select')].filter((_, k) => k % 2 === 0);
    const before = await until(() => box() && !box().hidden && sets().length, 4000, 'the State panel');
    // The traffic light's states set every key: the next row is a memory.
    button('+ Row', box()).click();
    const added = await until(() => sets().length > before && sets().at(-1), 3000, 'a new row');
    const group = added.selectedOptions[0]?.parentElement?.label;
    expect(group === 'Memory', `the new row is from “${group}”`);
    // Take it away again (the later checks use the traffic light as it was).
    const dels = [...box().querySelectorAll('.studio-table button[title="Remove row"]')];
    dels.at(-1).click();
    await until(() => sets().length === before, 3000, 'the row removed');
  });

  await check('the preview: pointing at the drawing lights up the Drawing tab', async () => {
    await openTab('Preview');
    const view = await until(() => doc.querySelector('#pane [data-view="schema"]'), 6000, 'the drawing in the preview');
    view.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, composed: true }));
    const lit = () => $$('#tabs button.ps-tab-hint').map((b) => b.textContent);
    await until(() => lit().some((t) => t.startsWith('Drawing')), 2000, () => `the Drawing tab lit (lit: ${lit().join(', ') || 'none'})`);
    // The controls bar lights the sidebar's Controls box.
    const bar = doc.querySelector('#pane [data-view-kind="nav"]');
    if (bar) {
      bar.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, composed: true }));
      await until(() => doc.querySelector('#side > section.ps-side-hint'), 2000, 'the Controls box lit');
    }
    doc.querySelector('#pane .ps-preview').dispatchEvent(new PointerEvent('pointerleave'));
    await until(() => !lit().length, 2000, 'the hint gone');
    expect(!doc.querySelector('#side > section.ps-side-hint'), 'the Controls hint stayed');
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
    expect(files.has('modules/runtime-js/keyframes.js'), 'no keyframes.js in the export');
    expect(files.has('modules/runtime-js/fsm.js'), 'no fsm.js in the export');
    expect(!names.some((n) => n.endsWith('.wasm')), 'pure-JS export should not include .wasm');
    // As the published page: the exported module and the instance's generated files.
    const dec = new TextDecoder();
    const kfUrl = URL.createObjectURL(new Blob([dec.decode(files.get('modules/runtime-js/keyframes.js'))], { type: 'text/javascript' }));
    try {
      const fsmJs = dec.decode(files.get('modules/runtime-js/fsm.js')).replace("'./keyframes.js'", JSON.stringify(kfUrl));
      await loadWasmFromBlobs('upload://smoke-export', fsmJs);
    } finally {
      URL.revokeObjectURL(kfUrl);
    }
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
    const drawn = (id) => (fig.querySelector('[data-view-kind=svg] > .gizmo-view-body')?.shadowRoot || fig.querySelector('[data-view-kind=svg]')?.shadowRoot)?.querySelector(id);
    await until(() => drawn('#red-on'), 8000, 'the exported drawing');
    expect(btn('Start over'), `exported buttons: ${[...fig.querySelectorAll('button')].map((b) => b.textContent).join(', ')}`);
    btn('Press to cross').click();
    await until(() => /walk/i.test(fig.querySelector('.gizmo-nav-caption')?.textContent || ''), 6000, 'Walk in the exported figure');
    await until(() => Number(drawn('#walk')?.getAttribute('opacity')) > 0.5, 3000, 'the WALK sign to light up');
  });

  await check('Generate from… makes the schematic (the generated Drawing has no tab); its menu holds the earlier one again', async () => {
    await openTab('Drawing');
    await blockMenu('Generate from');
    await until(() => tabs().some((t) => /Schematic/.test(t)) && !tabs().includes('Drawing'), 6000, 'the Schematic tab, and no Drawing tab');
    await openTab('Schematic');
    await until(() => doc.querySelector('#pane svg'), 8000, 'the schematic canvas');
    expect(visibleSide().length >= 4, `sidebar: ${visibleSide().join(',')}`);
    await blockMenu('Drawing: hold the earlier one again');
    await until(() => !tabs().some((t) => /Schematic/.test(t)) && tabs().includes('Drawing'), 6000, 'the Drawing tab back, the Schematic tab gone');
    expect(text('#status').startsWith('OK'), `status: ${text('#status')}`);
  });

  await check('a generated drawing can be kept as plain SVG (its tab comes back)', async () => {
    await openTab('Drawing');
    await blockMenu('Generate from');
    await until(() => !tabs().includes('Drawing'), 6000, 'no Drawing tab');
    await openTab('Schematic');
    await blockMenu('Drawing: keep as plain SVG');
    await until(() => tabs().includes('Drawing'), 6000, 'the Drawing tab back');
    await openTab('Drawing');
    await until(() => /Held here/.test(doc.querySelector('#pane .ps-block-menu')?.options[0]?.text || ''), 6000, 'the drawing held');
    await blockMenu('Generate from');
    await until(() => !tabs().includes('Drawing'), 6000, 'no Drawing tab again');
  });

  await check('a drawing kept as SVG still belongs to its schematic; switching to another generator asks first', async () => {
    await openTab('Schematic');
    await blockMenu('Drawing: keep as plain SVG');
    await until(() => tabs().includes('Drawing') && tabs().some((t) => /Schematic/.test(t)), 6000, 'the Drawing tab, the Schematic kept');
    await openTab('Drawing');
    const m = await until(() => doc.querySelector('#pane .ps-block-menu'), 4000, 'the block menu');
    const opts = [...m.options].map((o) => o.text);
    expect(opts.includes('Generate from Schematic again') && opts.includes('Switch to Neuron…') && !opts.includes('Generate from Neuron'), `menu: ${opts.join(' | ')}`);
    let asked = '';
    frame.contentWindow.confirm = (q) => ((asked = q), false);
    await blockMenu('Switch to Neuron…');
    expect(/comes from the Schematic/.test(asked) && tabs().includes('Drawing'), `asked “${asked}”; tabs ${tabs().join(' | ')}`);
    frame.contentWindow.confirm = () => true;
    // Back to the schematic (the note check below uses it).
    await blockMenu('Generate from Schematic again');
    await until(() => !tabs().includes('Drawing'), 6000, 'no Drawing tab again');
  });

  await check('a new instance can start from a generator: a state machine whose drawing a neuron makes', async () => {
    await newInstance('fsm', 'smoke-from-network', { from: '/morphology' });
    await until(() => tabs().includes('Neuron') && !tabs().includes('Drawing'), 6000, 'the Neuron tab, no Drawing tab');
    await until(() => doc.querySelector('#pane .dpc-m-canvas svg [data-comp]'), 6000, () => `the morphology editor (tabs ${$$('#tabs button').map((b) => b.textContent + (b.classList.contains('on') ? '*' : '')).join(' | ')})`);
    // The one problem: the machine has no states yet (the neuron is fine).
    await until(() => /no states yet/.test(doc.querySelector('.ps-problems')?.textContent || ''), 8000, 'the problem: no states yet');
    const problems = doc.querySelector('.ps-problems').textContent;
    expect(text('#status').startsWith('1 problem') && !/morphology|neuron/i.test(problems), `status ${text('#status')}: ${problems}`);
    $$('#instances button').find((b) => b.firstChild.textContent === 'smoke-light').click();
    await until(() => doc.querySelector('#instances button.on')?.firstChild?.textContent === 'smoke-light', 6000, 'smoke-light open');
  });

  await check('a note made in schem’s editor is kept in the schematic (for an agent’s get_notes)', async () => {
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

  await check('dpc’s simulation editor shows the live simulated timeline and edits input spikes', async () => {
    // A trace player playing a dynamics simulation (an example the dpc component brings).
    await newInstance('trace-player', 'smoke-network', { example: 'dpc-sequence1' });
    await openTab('Simulation');
    const sections = await until(() => $$('#pane summary').map((s) => s.textContent), 6000, 'the simulation editor');
    expect(sections.some((s) => s.startsWith('Inputs')) && sections.some((s) => s.startsWith('Synapses')), `sections: ${sections.join(',')}`);
    await until(() => doc.querySelector('#pane .dpc-d-timeline [data-lane="syn_a1"]'), 6000, 'the simulated timeline in the editor');
    // The figure shows the blog's drawing of that neuron (held; morphology could make one).
    await openTab('Preview');
    // (Views draw in shadow roots.)
    const inFigure = () => $$('#pane .gizmo *').some((e) => e.shadowRoot?.querySelector('#soma-body'));
    await until(inFigure, 8000, 'the neuron in the figure');
    // The trace is simulated again in the page: readers reverse the inputs' order.
    (await until(() => button('Reverse order', doc.getElementById('pane')), 6000, 'Reverse order')).click();
    await until(() => button('Original order', doc.getElementById('pane')), 4000, 'Original order');
  });

  await check('the preview: dragging an input’s edge on the timeline moves it', async () => {
    // smoke-network (the dpc example) lets readers drag its inputs' edges; marks carry data-mark.
    await openTab('Preview');
    const marks = () => $$('#pane .gizmo *').flatMap((e) => (e.shadowRoot ? [...e.shadowRoot.querySelectorAll('[data-mark][data-draggable]')] : []));
    const mark = await until(() => marks()[0], 8000, 'a draggable mark on the timeline');
    const id = mark.getAttribute('data-mark');
    const find = () => marks().find((m) => m.getAttribute('data-mark') === id);
    const x0 = mark.getBoundingClientRect().left;
    const r = mark.getBoundingClientRect();
    const at = (x) => ({ bubbles: true, composed: true, button: 0, pointerId: 1, clientX: x, clientY: r.top + r.height / 2 });
    const x = r.left + 1;
    mark.dispatchEvent(new PointerEvent('pointerdown', at(x)));
    for (let k = 1; k <= 5; k++) {
      mark.dispatchEvent(new PointerEvent('pointermove', at(x + k * 8)));
      await wait(30);
    }
    mark.dispatchEvent(new PointerEvent('pointerup', at(x + 40)));
    await until(() => Math.abs((find()?.getBoundingClientRect().left ?? x0) - x0) > 3, 4000, `mark ${id} to move`);
  });

  await check('the Trace tab edits a held trace directly on its timeline', async () => {
    await newInstance('trace-player', 'smoke-lanes');
    await openTab('Trace');
    await until(() => doc.querySelector('#pane .tr-wrap svg.tr-svg'), 4000, 'the interactive trace editor');
    button('+ Channel', doc.getElementById('pane')).click();
    const kindSel = await until(() => doc.querySelector('#pane .tr-gutter select.tr-kind'), 4000, 'the channel kind selector');
    kindSel.value = 'intervals';
    kindSel.dispatchEvent(new Event('change'));
    await until(() => button('Arrows', doc.getElementById('pane')), 4000, 'the Arrows look pill');
    button('Arrows', doc.getElementById('pane')).click();
    button('Edge', doc.getElementById('pane')).click();
    button('+ Marker', doc.getElementById('pane')).click();
    await until(() => doc.querySelector('#pane [data-mark^="marker:"]'), 4000, 'the marker on the timeline');
    await openTab('Preview');
    await until(() => $$('#pane .gizmo *').some((e) => e.shadowRoot?.querySelector('[data-mark^="marker:"]')), 6000, 'the marker in the preview');
  });

  await check('multi-view linking: view badge and view selection highlights tabs', async () => {
    await openTab('Trace');
    const badge = await until(() => doc.querySelector('#pane .ps-views-badge'), 4000, 'Views badge in Trace header');
    expect(/Drawing/.test(badge.textContent) && /Timeline/.test(badge.textContent), `badge: ${badge.textContent}`);
    await openTab('Preview');
    const tlPill = await until(() => doc.querySelector('#pane .ps-view-pills button[data-slot="activity"]'), 4000, 'Timeline view pill');
    tlPill.click();
    await until(() => $$('#tabs button.ps-tab-selected').some((b) => b.textContent.startsWith('Trace')), 3000, 'Trace tab highlighted');
  });

  await check('dpc morphology and simulation pair together on a trace player', async () => {
    await newInstance('trace-player', 'smoke-dpc-split', { from: '/morphology' });
    await until(() => tabs().includes('Neuron') && tabs().includes('Trace'), 6000, 'Neuron and Trace tabs');
    await openTab('Trace');
    await blockMenu('Generate from Simulation');
    await until(() => tabs().includes('Neuron') && tabs().includes('Simulation') && !tabs().includes('Trace'), 6000, 'Neuron and Simulation tabs');
    await until(() => doc.querySelector('#pane .dpc-d-timeline [data-lane="syn_a1"]'), 6000, 'the simulated timeline');
    await openTab('Preview');
    await until(() => $$('#pane .gizmo *').some((e) => e.shadowRoot?.querySelector('[data-comp="soma"]')), 6000, 'generated neuron in preview');
  });

  await check('files: a recording is added in its field and deleted again; Reading simulator output shows only then; form labels are words', async () => {
    await newInstance('trace-player', 'smoke-trace');
    await openTab('Trace');
    // "Reading simulator output" only shows while the trace is read from a file.
    const reading = () => visibleSide().some((n) => /Reading simulator output/.test(n));
    await wait(500);
    expect(!reading(), `a held trace, yet the sidebar shows Reading simulator output`);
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
    await until(reading, 4000, '"Reading simulator output" with a recording');
    (await until(() => button('Delete file', doc.getElementById('side')), 4000, 'Delete file')).click();
    await until(() => /missing/.test(doc.querySelector('.ps-problems')?.textContent || ''), 6000, 'the recording to be gone');
  });

  await check('one list: every instance, each with its gizmo', async () => {
    const chips = $$('#instances button').filter((b) => b.querySelector('.ps-chip-type'));
    const of = (slug) => chips.find((b) => b.firstChild.textContent === slug)?.querySelector('.ps-chip-type').textContent;
    expect(of('smoke-light') === 'State machine' && of('smoke-trace') === 'Trace player' && of('smoke-network'),
      `chips: ${chips.map((b) => b.textContent).join(', ')}`);
    const card = await gizmoCard('fsm');
    expect(card.querySelector('.ps-gizmo-desc')?.textContent && button('New instance…', card), 'the gizmo menu card');
    doc.getElementById('packagesDialog').close();
  });

  await check('FSM polish: faint link to picture key in Memory panel and Escape clears selection', async () => {
    $$('#instances button').find((b) => b.firstChild.textContent === 'smoke-light').click();
    await until(() => doc.querySelector('#instances button.on')?.firstChild?.textContent === 'smoke-light', 6000, 'smoke-light open');
    await openTab('State machine');
    await until(() => node('walk'), 4000, 'walk node');
    node('walk').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await until(() => node('walk')?.classList.contains('live'), 3000, 'walk selected');
    await until(() => $$('#pane .studio-fsm-links path').length >= 1, 3000, 'faint link to picture key');
    const stage = doc.querySelector('#pane .studio-fsm-stage');
    stage.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await until(() => !node('walk')?.classList.contains('live'), 3000, 'Escape deselected walk');
  });

  await check('Preview Notes (Step 30): drop a note on an SVG drawing and resolve it', async () => {
    await openTab('Preview');
    const notesBtn = await until(() => doc.querySelector('#pane .ps-notes-btn'), 4000, 'Notes button');
    notesBtn.click();
    await until(() => doc.querySelector('#pane .ps-notes-bar') && !doc.querySelector('#pane .ps-notes-bar').hidden, 3000, 'Notes bar');
    const viewEl = await until(() => doc.querySelector('#pane [data-view="schema"]'), 4000, 'schema view');
    const r = viewEl.getBoundingClientRect();
    viewEl.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }));
    const comp = await until(() => doc.querySelector('#pane .ps-note-composer'), 3000, 'note composer');
    comp.querySelector('input').value = 'check timing';
    comp.querySelector('button[type="submit"]').click();
    const chip = await until(() => $$('#pane .ps-note-chip').find((c) => c.textContent.includes('check timing')), 4000, 'note chip');
    expect(chip, 'check timing note chip');
    await until(() => (doc.querySelector('#pane [data-view="schema"] > .gizmo-view-body')?.shadowRoot || doc.querySelector('#pane [data-view="schema"]')?.shadowRoot)?.querySelector('.gz-ann'), 4000, 'annotation layer in preview');
    chip.querySelector('button').click();
    await until(() => !$$('#pane .ps-note-chip').some((c) => c.textContent.includes('check timing')), 4000, 'note resolved');
    notesBtn.click(); // toggle Notes mode off
  });

  await check('Preview Pointing (Step 31): point on preview and dismiss marker', async () => {
    await openTab('Preview');
    const ptBtn = await until(() => doc.querySelector('#pane .ps-point-btn'), 4000, 'Point button');
    ptBtn.click();
    const viewEl = await until(() => doc.querySelector('#pane [data-view="schema"]'), 4000, 'schema view');
    const r = viewEl.getBoundingClientRect();
    viewEl.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }));
    const marker = await until(() => doc.querySelector('#pane .ps-pointer-marker'), 3000, 'pointer marker');
    marker.querySelector('.ps-pointer-tag button').click();
    await until(() => !doc.querySelector('#pane .ps-pointer-marker'), 3000, 'pointer marker dismissed');
    ptBtn.click();
  });

  await check('change type: a state machine becomes direct input, keeping its drawing', async () => {
    $$('#instances button').find((b) => b.firstChild.textContent === 'smoke-light').click();
    await until(() => doc.querySelector('#instances button.on')?.firstChild?.textContent === 'smoke-light', 6000, 'smoke-light open');
    doc.querySelector('#instances button.on .ps-chip-type').click();
    const d = await until(() => doc.getElementById('typeDialog').open && doc.getElementById('typeDialog'), 4000, 'the change-type dialog');
    const sel = d.querySelector('#typeSelect');
    sel.value = 'keyframe-inspector';
    sel.dispatchEvent(new Event('change'));
    const keeps = d.querySelector('#typeKeeps').textContent;
    const drops = d.querySelector('#typeDrops').textContent;
    expect(/Drawing/.test(keeps) && /State machine/.test(drops), `keeps “${keeps}”, drops “${drops}”`);
    d.querySelector('#typeOk').click();
    await until(() => doc.querySelector('#instances button.on .ps-chip-type')?.textContent === 'Direct input', 6000, 'the chip to say Direct input');
    // (Its drawing is generated from the schematic here, which direct input does the same way.)
    await until(() => tabs().some((t) => /^(Drawing|Schematic)/.test(t)) && !tabs().some((t) => t.startsWith('State machine')), 6000, 'the drawing’s tab and no State machine tab');
  });

  await check('uploaded .tar editors (Step 28): bundles relative JS imports and CSS from editors/', async () => {
    const [jsBytes, wasmBytes] = await Promise.all([
      fetch('../engines/studio/pkg/gizmo_studio.js').then((r) => r.arrayBuffer()).then((b) => new Uint8Array(b)),
      fetch('../engines/studio/pkg/gizmo_studio_bg.wasm').then((r) => r.arrayBuffer()).then((b) => new Uint8Array(b)),
    ]);
    const enc = new TextEncoder();
    const files = new Map([
      ['modules/gizmo_studio/gizmo_studio.js', jsBytes],
      ['modules/gizmo_studio/gizmo_studio_bg.wasm', wasmBytes],
      ['editors/schem/editor/schem.js', enc.encode("import { greet } from './helper.js';\nexport const cssUrl = new URL('./style.css', import.meta.url).href;\nexport const msg = greet();\n")],
      ['editors/schem/editor/helper.js', enc.encode("export const greet = () => 'ok-from-tar-editor';\n")],
      ['editors/schem/editor/style.css', enc.encode(".test { color: red; }\n")],
    ]);
    const src = await uploadedPackages('test-tar', files);
    const ed = src.editors.find((e) => e.id === 'schem');
    expect(ed && ed.uploaded && ed.moduleUrl.startsWith('blob:'), 'schem editor bundled as blob URL');
    const mod = await import(ed.moduleUrl);
    expect(mod.msg === 'ok-from-tar-editor' && mod.cssUrl.startsWith('blob:'), `imported tar editor: ${mod.msg}`);
  });

  await check('schem multi-session (Step 28): two independent schem sessions run side by side on one page', async () => {
    const [schemMod, wasmMod] = await Promise.all([
      import('../engines/studio/editors/schem/editor/schem.js'),
      import('../engines/studio/pkg/gizmo_studio.js'),
    ]);
    await wasmMod.default();
    const c1 = doc.createElement('div');
    const c2 = doc.createElement('div');
    c1.style.cssText = 'width:400px;height:300px;';
    c2.style.cssText = 'width:400px;height:300px;';
    doc.body.append(c1, c2);
    const makeSchem = (name) => ({ slug: name.toLowerCase(), name, grid: 1, components: [], nets: [], probes: [] });
    const s1 = await schemMod.open({ value: makeSchem('First'), onChange: () => {}, wasm: wasmMod, inStudio: true });
    const s2 = await schemMod.open({ value: makeSchem('Second'), onChange: () => {}, wasm: wasmMod, inStudio: true });
    s1.mount('canvas', c1);
    s2.mount('canvas', c2);
    await until(() => c1.querySelector('svg') && c2.querySelector('svg'), 6000, 'both schem canvases mounted');
    expect(c1.querySelector('#schemTitleLabel')?.textContent === 'First', `c1 title: ${c1.querySelector('#schemTitleLabel')?.textContent}`);
    expect(c2.querySelector('#schemTitleLabel')?.textContent === 'Second', `c2 title: ${c2.querySelector('#schemTitleLabel')?.textContent}`);
    s1.update(makeSchem('First Updated'));
    await until(() => c1.querySelector('#schemTitleLabel')?.textContent === 'First Updated', 4000, 'c1 updated independently');
    expect(c2.querySelector('#schemTitleLabel')?.textContent === 'Second', 'c2 untouched after s1.update');
    s1.close();
    expect(!c1.querySelector('svg') && c2.querySelector('svg'), 's1 closed without affecting s2');
    expect(c2.querySelector('#schemTitleLabel')?.textContent === 'Second', 'c2 still intact after s1.close');
    s2.close();
    c1.remove();
    c2.remove();
  });

  await check('Studio UX fixes: fit-to-view stability, notes bar auto-hide, FSM actions, analog trace edit, and single-gizmo Download .tar', async () => {
    // 1. Fit-to-view stability + Notes bar auto-hide
    await openTab('Preview');
    const fig = await until(() => doc.querySelector('#pane figure.gizmo'), 6000, 'preview figure');
    const sizeSel = doc.querySelector('#pane .ps-preview-bar select');
    sizeSel.value = 'fit';
    sizeSel.dispatchEvent(new Event('change'));
    await wait(300);
    const w1 = fig.getBoundingClientRect().width;
    await wait(600);
    const w2 = fig.getBoundingClientRect().width;
    expect(Math.abs(w2 - w1) <= 2, `fit-to-view shrank over time: ${w1} -> ${w2}`);

    // 2. Single-gizmo Download .tar vs Download all
    const activeSlug = doc.querySelector('#instances button.on')?.firstChild?.textContent;
    const dlAllBtn = doc.getElementById('btnExportAll');
    expect(dlAllBtn && !dlAllBtn.hidden, 'Download all button visible with multiple instances');
    const captureDownload = async (btnEl) => {
      const win = frame.contentWindow;
      let blob = null;
      const make = win.URL.createObjectURL;
      const click = win.HTMLAnchorElement.prototype.click;
      win.URL.createObjectURL = (b) => ((blob = b), make.call(win.URL, b));
      win.HTMLAnchorElement.prototype.click = function () { if (!this.download) click.call(this); };
      try {
        btnEl.click();
        await until(() => blob, 8000, 'tar export');
      } finally {
        win.URL.createObjectURL = make;
        win.HTMLAnchorElement.prototype.click = click;
      }
      return [...parseTar(await blob.arrayBuffer()).keys()];
    };
    const singleNames = await captureDownload(doc.getElementById('btnExport'));
    const singleSlugs = new Set(singleNames.map((n) => /^instances\/([^/]+)\//.exec(n)?.[1]).filter(Boolean));
    expect(singleSlugs.size === 1 && singleSlugs.has(activeSlug), `single export slugs: ${[...singleSlugs]}`);
    const allNames = await captureDownload(dlAllBtn);
    const allSlugs = new Set(allNames.map((n) => /^instances\/([^/]+)\//.exec(n)?.[1]).filter(Boolean));
    expect(allSlugs.size > 1, `all export slugs: ${[...allSlugs]}`);

    // 3. FSM + Action and Actions (N) management + empty Notes bar toggle
    await newInstance('fsm', 'smoke-actions');
    await openTab('Preview');
    const nb = await until(() => doc.querySelector('#pane .ps-notes-bar'), 4000, 'notes bar');
    expect(nb.hidden, `empty notes bar should start hidden (on=${doc.querySelector('#pane .ps-notes-btn')?.className}, text=${nb.textContent})`);
    doc.querySelector('#pane .ps-notes-btn').click();
    await until(() => !nb.hidden, 2000, 'notes bar opens in Notes mode');
    doc.querySelector('#pane .ps-notes-btn').click();
    await until(() => nb.hidden, 2000, 'empty notes bar hides when Notes mode turns off');

    await openTab('State machine');
    await until(() => button('+ Action', doc.getElementById('pane')), 4000, '+ Action button');
    button('+ Action', doc.getElementById('pane')).click();
    await until(() => doc.querySelector('#side .studio-act-row'), 4000, 'action row in Machine panel');
    expect(doc.getElementById('side').textContent.includes('Actions (2)'), 'Actions (2) header');
    doc.querySelector('#side .studio-act-row button[title*="Delete action"]').click();
    await until(() => doc.getElementById('side').textContent.includes('Actions (1)'), 4000, 'action deleted');

    // 4. Analog trace editing (draggable sample markers, key binding hint, + Point on inverter's v(x))
    await newInstance('trace-player', 'smoke-analog');
    await openTab('Trace');
    const vxLane = await until(() => doc.querySelector('#pane .tr-gutter[data-lane="v(x)"]'), 4000, 'v(x) analog lane');
    vxLane.click();
    await until(() => button('+ Point', doc.getElementById('side')), 4000, '+ Point button in Channel panel');
    expect(doc.getElementById('side').textContent.includes('Drives drawing key “v(x)”'), 'drawing key binding hint');
    expect(doc.getElementById('side').textContent.includes('Samples (7)'), 'Samples (7) initially');
    const samplePt = await until(() => doc.querySelector('#pane circle[data-mark="sample:0:3"][data-draggable]'), 4000, 'draggable sample marker');
    const valInputsBefore = [...doc.querySelectorAll('#side .tr-side-item input[title="Value"]')].map((i) => i.value);
    const trSvg = doc.querySelector('#pane svg.tr-svg');
    const ptR = samplePt.getBoundingClientRect();
    trSvg.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, composed: true, button: 0, pointerId: 1, clientX: ptR.left + ptR.width / 2, clientY: ptR.top + ptR.height / 2 }));
    trSvg.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, composed: true, button: 0, pointerId: 1, clientX: ptR.left + ptR.width / 2, clientY: ptR.top - 12 }));
    trSvg.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, composed: true, button: 0, pointerId: 1, clientX: ptR.left + ptR.width / 2, clientY: ptR.top - 12 }));
    await until(() => {
      const now = [...doc.querySelectorAll('#side .tr-side-item input[title="Value"]')].map((i) => i.value);
      return now[3] !== undefined && now[3] !== valInputsBefore[3];
    }, 4000, 'sample value updated after dragging marker');
    button('+ Point', doc.getElementById('side')).click();
    await until(() => doc.getElementById('side').textContent.includes('Samples (8)'), 4000, 'Samples (8) after + Point');
  });

  await check('acceptance flows (Step 23): inverter, walkthrough, trace, and DPC figure from scratch', async () => {
    await newInstance('keyframe-inspector', 'acc-inverter', { from: '/schematics/schema' });
    await openTab('Preview');
    await until(() => (doc.querySelector('#pane [data-view="schema"] > .gizmo-view-body')?.shadowRoot || doc.querySelector('#pane [data-view="schema"]')?.shadowRoot)?.querySelector('svg'), 8000, 'acc-inverter preview SVG');

    await newInstance('fsm', 'acc-walkthrough', { from: '/schematics/schema' });
    await openTab('State machine');
    await until(() => button('+ State', doc.getElementById('pane')), 4000, '+ State button');
    button('+ State', doc.getElementById('pane')).click();
    await until(() => doc.querySelector('#pane .studio-fsm-svg [data-state="s1"]'), 4000, 's1 state added');
    await openTab('Preview');
    await until(() => (doc.querySelector('#pane [data-view="schema"] > .gizmo-view-body')?.shadowRoot || doc.querySelector('#pane [data-view="schema"]')?.shadowRoot)?.querySelector('svg'), 8000, 'acc-walkthrough preview SVG');

    await newInstance('trace-player', 'acc-trace', { example: 'inverter' });
    await openTab('Preview');
    await until(() => doc.querySelector('#pane [data-view="activity"]'), 8000, 'acc-trace timeline');

    await newInstance('trace-player', 'acc-dpc', { example: 'dpc-sequence1' });
    await openTab('Preview');
    await until(() => doc.querySelector('#pane [data-view="activity"]'), 8000, 'acc-dpc timeline');
  });

  await check('key bindings: unified sidebar UI binds FSM signals and trace channels to drawing keys', async () => {
    await newInstance('fsm', 'smoke-bind-fsm');
    await openTab('Preview');
    const kbBox = await until(() => $$('#side > section').find((b) => b.title === 'Key bindings' && !b.hidden), 6000, 'Key bindings box on fsm Preview');
    const walkRow = await until(() => kbBox.querySelector('.kb-row[data-key="walk"]'), 4000, 'walk key row');
    const sel = walkRow.querySelector('select.kb-sel');
    const opts = [...sel.options].map((o) => o.value);
    expect(opts.includes('green') && opts.includes('crossings'), `missing fsm signals in Key bindings: ${opts.join(', ')}`);
    const walkEl = () => (doc.querySelector('#pane [data-view="schema"] > .gizmo-view-body')?.shadowRoot || doc.querySelector('#pane [data-view="schema"]')?.shadowRoot)?.querySelector('#walk');
    await until(() => walkEl(), 4000, '#walk in preview');
    expect(Number(walkEl().getAttribute('opacity')) < 0.5, 'walk should start off in go state');
    sel.value = 'green';
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    await until(() => Number(walkEl()?.getAttribute('opacity')) > 0.5, 4000, 'walk lit after binding walk <- green');
    const resetBtn = await until(() => kbBox.querySelector('.kb-reset'), 3000, 'Use defaults button in Key bindings');
    resetBtn.click();
    await until(() => Number(walkEl()?.getAttribute('opacity')) < 0.5, 4000, 'walk off again after Use defaults');

    await newInstance('trace-player', 'smoke-bind-tp', { example: 'inverter' });
    await openTab('Preview');
    const tpBox = await until(() => $$('#side > section').find((b) => b.title === 'Key bindings' && !b.hidden), 6000, 'Key bindings box on trace-player Preview');
    const tpRow = await until(() => tpBox.querySelector('.kb-row'), 4000, 'drawing key row on trace-player');
    expect(tpRow.querySelector('select.kb-sel').options.length >= 2, 'trace-player Key bindings dropdown populated');
  });

  await check('Arrange mode: side-by-side grid, columns edit, Float over nest, canvas expansion, and Put in grid', async () => {
    await newInstance('trace-player', 'smoke-arrange', { example: 'inverter' });
    await openTab('Preview');
    await until(() => doc.querySelector('#pane [data-view="activity"]'), 8000, 'arrange initial preview');
    const editModeBtn = await until(() => button('Edit layout', doc.querySelector('#pane .ps-preview-bar')), 4000, 'Edit layout button');
    editModeBtn.click();
    const gridBtn = await until(() => button('Side-by-side grid', doc.querySelector('#pane .ps-arrange-bar')), 4000, 'Side-by-side grid button');
    gridBtn.click();
    await until(() => doc.querySelector('#pane figure.gizmo .gizmo-box[data-layout-path="/layout"]')?.style.display === 'grid', 4000, 'grid root in preview');
    const colInput = await until(() => doc.querySelector('#pane .ps-arrange-bar input[placeholder="1fr 1fr"]'), 4000, 'Columns input');
    colInput.value = '2fr 3fr';
    colInput.dispatchEvent(new Event('change', { bubbles: true }));
    await until(() => doc.querySelector('#pane figure.gizmo .gizmo-box[data-layout-path="/layout"]')?.style.gridTemplateColumns === '2fr 3fr', 4000, 'updated grid columns');
    const actFrame = await until(() => doc.querySelector('#pane .ps-arrange-frame[data-path="/layout/children/1"]'), 4000, 'activity grid frame');
    actFrame.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1 }));
    actFrame.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0, pointerId: 1 }));
    const floatBtn = await until(() => button('Float over schema', doc.querySelector('#pane .ps-arrange-bar')), 4000, 'Float over schema button');
    floatBtn.click();
    await until(() => doc.querySelector('#pane figure.gizmo [data-view="schema"] [data-view="activity"]'), 4000, 'activity nested inside schema');
    const schemaBox = doc.querySelector('#pane figure.gizmo [data-view="schema"]');
    expect(getComputedStyle(schemaBox).overflow === 'visible', 'parent view allows nested overflow');
    // Drag the nested inset past the bottom-right edge and verify .gizmo-stage expands its padding.
    const nestedFrame = await until(() => {
      const f = doc.querySelector('#pane .ps-arrange-frame[data-path="/layout/children/0"]');
      return f && f.getBoundingClientRect().height > 20 ? f : null;
    }, 6000, 'nested activity frame');
    const nr = nestedFrame.getBoundingClientRect();
    nestedFrame.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 2, clientX: nr.left + 8, clientY: nr.top + 8 }));
    nestedFrame.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 2, clientX: nr.left + 128, clientY: nr.top + 108 }));
    nestedFrame.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 2, clientX: nr.left + 128, clientY: nr.top + 108 }));
    await until(() => {
      const stage = doc.querySelector('#pane figure.gizmo .gizmo-stage');
      if (!stage) return false;
      const cs = getComputedStyle(stage);
      return parseFloat(cs.paddingRight) > 5 && parseFloat(cs.paddingBottom) > 5;
    }, 5000, 'stage padding expanded for overhanging nested view');
    const putBtn = await until(() => button('Put in grid', doc.querySelector('#pane .ps-arrange-bar')), 4000, 'Put in grid button');
    putBtn.click();
    await until(() => doc.querySelector('#pane figure.gizmo .gizmo-box[data-layout-path="/layout"]')?.style.display === 'grid', 4000, 'back in grid');
    button('Preview', doc.querySelector('#pane .ps-preview-bar')).click();
  });

  await check('Edit controls: wire schematic component to FSM action from Preview', async () => {
    await newInstance('fsm', 'smoke-bind-clicks', { from: '/schematics/schema' });
    await openTab('State machine');
    await until(() => button('+ State', doc.getElementById('pane')), 4000, '+ State button');
    button('+ State', doc.getElementById('pane')).click();
    await until(() => doc.querySelector('#pane .studio-fsm-svg [data-state="s1"]'), 4000, 's1 state added');
    await openTab('Preview');
    const schemaSvg = () => doc.querySelector('#pane [data-view="schema"] > .gizmo-view-body')?.shadowRoot?.querySelector('svg');
    await until(() => schemaSvg()?.querySelector('[data-comp]'), 8000, 'schematic component in Preview');
    button('Edit controls', doc.querySelector('#pane .ps-preview-bar')).click();
    const targetComp = schemaSvg().querySelector('[data-comp]');
    const compId = targetComp.getAttribute('data-comp');
    targetComp.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, composed: true, button: 0, pointerId: 1 }));
    const bindBtn = await until(() => button('Bind', doc.querySelector('#pane .ps-arrange-bar:not([hidden])')), 4000, `Bind button for ${compId}`);
    const nameIn = doc.querySelector('#pane .ps-arrange-bar:not([hidden]) input[list="ps-bind-dl"]');
    nameIn.value = 'next';
    nameIn.dispatchEvent(new Event('change', { bubbles: true }));
    bindBtn.click();
    await until(() => doc.querySelector('#pane .ps-bind-badge'), 4000, 'bind badge overlay');
    button('Preview', doc.querySelector('#pane .ps-preview-bar')).click();
    await until(() => schemaSvg()?.querySelector(`[data-comp="${CSS.escape(compId)}"].gizmo-interactive`), 6000, 'component becomes .gizmo-interactive in Preview');
  });

  await check('SVG interactions (hover, hold, action), auto_nav: false, visible_when, and disabled_reason tooltips', async () => {
    const { definePackageInstance, initGizmos } = await import('../gizmo-host.js');
    const fig = document.createElement('figure');
    fig.id = 'smoke-inter-fig';
    log.append(fig);
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 60"><circle id="btnA" cx="30" cy="30" r="15" fill="#94a3b8"/><rect id="holdB" x="70" y="15" width="30" height="30" fill="#94a3b8"/><circle id="lamp" cx="60" cy="30" r="6" opacity="0"/></svg>';
    const docObj = {
      gizmo: 'fsm@1.0.0',
      layout: {
        style: { display: 'grid', gridTemplateColumns: '1fr', gap: '8px' },
        children: [
          { view: 'schema' },
          { controls: ['go_step', 'reset'], visible_when: 'hovered' },
        ],
      },
      views: {
        schema: {
          svg,
          keyframes: {
            base: { 'lamp.opacity': 0 },
            keys: {
              lit: [
                { name: 'off', coord: 0, values: { 'lamp.opacity': 0 } },
                { name: 'on', coord: 1, values: { 'lamp.opacity': 1 } },
              ],
            },
            interactions: [
              { target: 'btnA', action: 'go_step', hover: 'hovered' },
              { target: 'holdB', hold: 'held' },
            ],
          },
        },
      },
      engine: {
        initial: 's0',
        vars: {
          hovered: { value: 0, writable: true, kind: 'bool', auto_nav: false },
          held: { value: 0, writable: true, kind: 'bool', auto_nav: false },
        },
        states: {
          s0: { label: 'Start', set: { lit: { value: 0 } } },
          s1: { label: 'Done', set: { lit: { value: 1 } } },
        },
        transitions: [
          { from: 's0', to: 's1', on: 'go_step', label: 'Go step' },
          { from: 's0', to: 's1', on: 'secret_act', auto_nav: false },
        ],
      },
    };
    await definePackageInstance(fig, {
      module: '../engines/studio/runtime/fsm/gizmo_runtime.js',
      doc: docObj,
      assets: new Map(),
      file: async (p) => {
        if (p.endsWith('view.svg')) return URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
        if (p.endsWith('keyframes.json')) return URL.createObjectURL(new Blob([JSON.stringify(docObj.views.schema.keyframes)], { type: 'application/json' }));
        return '';
      },
      text: async (p) => (p.endsWith('controls.json') ? JSON.stringify({ items: [{ id: 'go_step', kind: 'action', label: 'Go step' }, { id: 'reset', kind: 'action', label: 'Reset' }] }) : '{}'),
    });
    await initGizmos(fig);
    fig.scrollIntoView();
    const svgRoot = await until(() => fig.querySelector('[data-view="schema"] > .gizmo-view-body')?.shadowRoot?.querySelector('svg'), 6000, `inter SVG (fallback: ${fig.querySelector('.gizmo-fallback')?.textContent || 'none'})`);
    const visBox = fig.querySelector('[data-visible-when="hovered"]');
    expect(visBox && visBox.hidden === true, 'visible_when box should start hidden');
    const resetBtn = [...fig.querySelectorAll('button[data-action="reset"]')].find(Boolean);
    expect(resetBtn && resetBtn.disabled && /initial state/i.test(resetBtn.title), `reset disabled_reason title: ${resetBtn?.title}`);
    expect(!fig.querySelector('button[data-action="secret_act"]'), 'auto_nav: false action should not appear in auto bar');
    const btnA = svgRoot.getElementById('btnA');
    const holdB = svgRoot.getElementById('holdB');
    btnA.dispatchEvent(new PointerEvent('pointerenter', { bubbles: true }));
    await until(() => visBox.hidden === false, 3000, 'visible_when box shown on hover');
    holdB.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1 }));
    btnA.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 2 }));
    btnA.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0, pointerId: 2 }));
    await until(() => Number(svgRoot.getElementById('lamp').getAttribute('opacity')) > 0.5, 4000, 'SVG action lights lamp');
    await until(() => Boolean(btnA.querySelector('title.gizmo-disabled-tip')), 3000, 'SVG disabled_reason <title> on btnA after leaving s0');
  });

  await check('player/timing@1 adaptor generates timing SVG view with #tcursor', async () => {
    const studioPkg = await import('../engines/studio/pkg/gizmo_studio.js');
    await studioPkg.default();
    const { definePackageInstance, initGizmos } = await import('../gizmo-host.js');
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><circle id="c" cx="50" cy="50" r="20"/></svg>';
    const docObj = {
      gizmo: 'fsm@1.0.0',
      views: {
        schema: {
          svg,
          keyframes: {
            base: { 'c.opacity': 0.2 },
            keys: { green: [{ name: 'off', coord: 0, values: { 'c.opacity': 0.2 } }, { name: 'on', coord: 1, values: { 'c.opacity': 1 } }] },
          },
        },
        timing: { adapted: { from: '/timing', by: 'player/timing@1' } },
      },
      timing: { signals: [{ key: 'green', label: 'Green' }], cursor: 'cursor' },
      engine: {
        initial: 's0',
        sequence: ['s0', 's1'],
        states: {
          s0: { label: 'S0', set: { green: { value: 0 }, cursor: { value: 0 } } },
          s1: { label: 'S1', set: { green: { value: 1 }, cursor: { value: 1 } } },
        },
        transitions: [{ from: 's0', to: 's1', on: 'next_step', label: 'Next' }],
      },
    };
    const gen = new Map();
    const genOut = studioPkg.package_generate('fsm', JSON.stringify(docObj), new Map());
    for (const [k, v] of genOut.entries()) gen.set(k, v);
    const dec = new TextDecoder();
    const timingKf = JSON.parse(dec.decode(gen.get('views/timing/keyframes.json')));
    const fig = document.createElement('figure');
    fig.id = 'smoke-timing-fig';
    log.append(fig);
    await definePackageInstance(fig, {
      module: '../engines/studio/runtime/fsm/gizmo_runtime.js',
      doc: {
        ...docObj,
        views: {
          ...docObj.views,
          timing: { kind: 'svg', keyframes: timingKf },
        },
      },
      assets: new Map(),
      file: async (p) => URL.createObjectURL(new Blob([gen.get(p)], { type: p.endsWith('.svg') ? 'image/svg+xml' : 'application/json' })),
      text: async (p) => dec.decode(gen.get(p)),
    });
    await initGizmos(fig);
    fig.scrollIntoView();
    const timingSvg = await until(() => fig.querySelector('[data-view="timing"] > .gizmo-view-body')?.shadowRoot?.querySelector('svg.gz-timing'), 6000, 'timing SVG in figure');
    expect(timingSvg.getElementById('tcursor'), 'timing SVG has #tcursor');
  });

  // Served on a folder (`gizmo studio <folder>`): Studio works on its instances, live.
  const served = await fetch('../api/workspace').then((r) => (r.ok ? r.json() : null), () => null);
  if (served?.instances.length) {
    const first = served.instances[0];
    frame.src = `../studio.html?store=${STORE}&workspace=1&instance=${first.slug}`;
    await new Promise((r) => frame.addEventListener('load', r, { once: true }));
    doc = frame.contentDocument;
    frame.contentWindow.confirm = () => true;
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
    await check('on a folder: removing an instance moves its folder to the Trash', async () => {
      await until(() => doc.querySelector('#instances button.on')?.firstChild?.textContent === 'from-the-page', 4000, 'from-the-page open');
      doc.querySelector('#instances button.on .ps-chip-x').click();
      await until(() => /Removed from-the-page/.test(text('#status')), 6000, 'the removal');
      const now = await (await fetch('../api/workspace')).json();
      expect(!now.instances.some((x) => x.slug === 'from-the-page'), `instances: ${now.instances.map((x) => x.slug).join(', ')}`);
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
