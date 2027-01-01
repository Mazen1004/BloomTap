import './style.css';
import { STAGE_STARTS, formatClock, progress, remainingMs, stageFor, treesThisMonth, type Session, type Stage } from './logic';
import { exportState, loadState, saveState } from './storage';
import { World } from './world/World';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const canvas = $<HTMLCanvasElement>('world');
const plantBtn = $<HTMLButtonElement>('plant');
const plantMain = $('plant-main');
const plantSub = $('plant-sub');
const giveUpBtn = $<HTMLButtonElement>('give-up');
const settingsBtn = $<HTMLButtonElement>('settings');
const hint = $('hint');
const stageEl = $('stage');
const countEl = $('count');
const barFill = $('bar-fill');
const bar = barFill.parentElement as HTMLElement;
const toastEl = $('toast');
const dialog = $<HTMLDialogElement>('settings-dialog');
const form = $<HTMLFormElement>('settings-form');

const badge = $('badge');
const banner = $('banner');
const overviewText = $('overview-text');
const overviewBtn = $<HTMLButtonElement>('overview');
const lookHint = $('look-hint');

// A knob on the progress bar where each new land begins.
const marks = STAGE_STARTS.map((at) => {
  const el = document.createElement('i');
  el.style.left = `${at * 100}%`;
  $('marks').append(el);
  return { at, el };
});

const params = new URLSearchParams(location.search);
let state = loadState();
const world = new World(canvas, {
  joystick: $('joystick'),
  quality: params.get('quality'),
  cam: params.get('cam'),
  time: params.get('time'),
});

// Fade the world in once trees and textures are ready (or after 6 s anyway).
const showWorld = () => document.body.classList.add('world-ready');
world.ready.then(showWorld);
setTimeout(showWorld, 6000);

// Test hook: deterministic screenshots and checks from automation.
(window as unknown as { __bloomtap: unknown }).__bloomtap = {
  world,
  ready: world.ready,
  setCam: (x: number, z: number, yawDeg: number, pitchDeg: number) => world.setCam(x, z, yawDeg, pitchDeg),
  info: () => world.info(),
};

// ?preview=0.5 shows the world at 50% of the goal without touching your data.
const previewParam = params.get('preview');
const preview = previewParam === null ? null : Math.min(1, Math.max(0, Number(previewParam) || 0));

function newId(): string {
  return crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function persist() {
  saveState(state);
}

function showStage(stage: Stage) {
  if (document.documentElement.dataset.stage === stage && stageEl.textContent === stage) return;
  document.documentElement.dataset.stage = stage;
  stageEl.textContent = stage;
  for (const use of document.querySelectorAll('.badge use')) use.setAttribute('href', `#i-${stage.toLowerCase()}`);
  badge.classList.remove('pop');
  void badge.offsetWidth; // restart the animation
  badge.classList.add('pop');
}

/** Redraw the header, button and world from `state`. */
function render(animateNewest = false) {
  const now = Date.now();
  const goal = state.settings.monthlyGoal;
  const count = preview === null ? treesThisMonth(state.sessions, now).length : Math.round(goal * preview);
  const p = progress(count, goal);

  countEl.textContent = `${count} / ${goal} trees`;
  barFill.style.width = `${p * 100}%`;
  bar.setAttribute('aria-valuenow', String(Math.round(p * 100)));
  world.setState(count, goal, p, animateNewest);
  // A new stage's name goes up together with its colours: see onStageUp.
  const shown = world.stagePending ? progress(count - 1, goal) : p;
  showStage(stageFor(shown));
  marks.forEach((m) => m.el.classList.toggle('on', shown >= m.at));
  hint.classList.toggle('gone', state.sessions.length > 0); // known after the first tree

  const active = state.active;
  plantBtn.classList.toggle('growing', !!active);
  giveUpBtn.hidden = !active;
  if (active) {
    const left = remainingMs(active, now);
    plantMain.textContent = formatClock(left);
    plantSub.textContent = 'growing';
    plantBtn.setAttribute('aria-label', `Tree growing, ${formatClock(left)} left`);
    hint.textContent = 'You can close this tab. The timer keeps going.';
    const total = active.endsAt - active.startedAt;
    world.setSapling(total > 0 ? 1 - left / total : 1);
  } else {
    plantMain.textContent = 'Plant';
    plantSub.textContent = `${state.settings.durationMin} min`;
    plantBtn.setAttribute('aria-label', `Plant a tree for ${state.settings.durationMin} minutes`);
    hint.textContent = 'Tap to plant. Hold for settings.';
    world.setSapling(null);
  }
}

// A new stage: its name on a big board and a fresh badge, while the colours
// sweep over the land. Never in the way of a tap.
let bannerTimer = 0;
world.onStageUp = ({ stage, final }) => {
  render();
  toastEl.classList.remove('show');
  $('banner-kicker').textContent = final ? 'Every tree planted' : 'Your land is now';
  $('banner-title').textContent = final ? 'Month complete!' : stage;
  banner.classList.toggle('final', final);
  banner.classList.add('show');
  clearTimeout(bannerTimer);
  bannerTimer = window.setTimeout(() => banner.classList.remove('show'), final ? 6500 : 4500);
};

let toastTimer = 0;
function toast(message: string) {
  toastEl.textContent = message;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toastEl.classList.remove('show'), 4000);
}

function notify(message: string) {
  if (!document.hidden || !('Notification' in window) || Notification.permission !== 'granted') return;
  try {
    new Notification('BloomTap', { body: message, icon: './icon.svg' });
  } catch {
    // Some mobile browsers only allow notifications from a service worker.
  }
}

/** One tap: start a session with the last-used length. */
function plant() {
  if (state.active) return;
  const now = Date.now();
  const durationMin = state.settings.durationMin;
  state.active = {
    id: newId(),
    startedAt: now,
    endsAt: now + durationMin * 60_000,
    durationMin,
    status: 'growing',
  };
  persist();
  scheduleEnd();
  render();
  // Asked inside the tap, as browsers require. Never blocks planting.
  if ('Notification' in window && Notification.permission === 'default') {
    Notification.requestPermission().catch(() => {});
  }
}

function finish(status: Session['status']) {
  const active = state.active;
  if (!active) return;
  const done: Session = { ...active, status, endsAt: status === 'done' ? active.endsAt : Date.now() };
  state.sessions.push(done);
  state.active = null;
  persist();
  render(status === 'done');
  if (status === 'done') {
    const goal = state.settings.monthlyGoal;
    const count = treesThisMonth(state.sessions, Date.now()).length;
    const msg = `Tree planted. ${count} / ${goal} this month.`;
    // On coming back to a finished session, wait until there is a world to see it in.
    void world.ready.then(() => toast(msg));
    notify(msg);
  } else {
    toast('That tree withered. The next one is a tap away.');
  }
}

/** Finish the session if its time has passed. Safe to call any time. */
function checkActive() {
  if (state.active && Date.now() >= state.active.endsAt) finish('done');
  else render();
}

// The timestamps are the source of truth. These timers only refresh the
// screen, so it doesn't matter when a hidden tab throttles them.
let endTimer = 0;
function scheduleEnd() {
  clearTimeout(endTimer);
  if (state.active) endTimer = window.setTimeout(checkActive, remainingMs(state.active, Date.now()) + 50);
}
setInterval(() => {
  if (state.active && !document.hidden) checkActive();
}, 1000);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) checkActive();
});

// Tap plants; holding the button (or the Settings link) opens settings.
let holdTimer = 0;
let held = false;
plantBtn.addEventListener('pointerdown', () => {
  held = false;
  holdTimer = window.setTimeout(() => {
    held = true;
    openSettings();
  }, 550);
});
const cancelHold = () => clearTimeout(holdTimer);
plantBtn.addEventListener('pointerup', cancelHold);
plantBtn.addEventListener('pointerleave', cancelHold);
plantBtn.addEventListener('pointercancel', cancelHold);
plantBtn.addEventListener('contextmenu', (e) => e.preventDefault());
plantBtn.addEventListener('click', () => {
  if (held) {
    held = false;
    return;
  }
  plant();
});

giveUpBtn.addEventListener('click', () => {
  if (confirm('Give up this tree? It will wither.')) finish('withered');
});

function openSettings() {
  (form.elements.namedItem('duration') as HTMLInputElement).value = String(state.settings.durationMin);
  (form.elements.namedItem('goal') as HTMLInputElement).value = String(state.settings.monthlyGoal);
  dialog.returnValue = ''; // so closing with Esc never counts as Save
  world.setPaused(true);
  dialog.showModal();
}
settingsBtn.addEventListener('click', openSettings);

dialog.addEventListener('close', () => {
  world.setPaused(false);
  if (dialog.returnValue !== 'save') return;
  const duration = Number((form.elements.namedItem('duration') as HTMLInputElement).value);
  const goal = Number((form.elements.namedItem('goal') as HTMLInputElement).value);
  if (duration >= 1) state.settings.durationMin = Math.round(duration);
  if (goal >= 1) state.settings.monthlyGoal = Math.round(goal);
  persist();
  render();
});

$<HTMLButtonElement>('export').addEventListener('click', () => exportState(state));

// First-person view: overview toggle and the controls hint.
const touch = matchMedia('(pointer: coarse)').matches;
const walkHint = touch ? 'Drag to look around. Use the stick to walk.' : 'Click the land to look around. WASD or arrows to walk.';
lookHint.textContent = walkHint;
overviewBtn.addEventListener('click', () => world.toggleOverview());
world.onModeChange = (mode) => {
  const up = mode === 'overview';
  overviewText.textContent = up ? 'Walk' : 'Overview';
  overviewBtn.setAttribute('aria-pressed', String(up));
  overviewBtn.disabled = mode === 'flying';
  document.body.classList.toggle('overview', mode !== 'walk');
};
// Once you have walked, you know how: the hint stays away on later visits too.
const KNOWS_WALKING = 'bloomtap:walked';
let walked = false;
try {
  walked = localStorage.getItem(KNOWS_WALKING) !== null;
} catch {
  // Storage may be blocked: then the hint simply shows each visit.
}
lookHint.classList.toggle('gone', walked);
world.controls.onLockChange = (locked) => {
  document.body.classList.toggle('looking', locked);
  lookHint.textContent = locked ? 'Esc to let go of the mouse.' : walkHint;
  lookHint.classList.toggle('gone', !locked && walked);
};
world.controls.onFirstMove = () => {
  window.setTimeout(() => {
    walked = true;
    if (!world.controls.locked) lookHint.classList.add('gone');
    try {
      localStorage.setItem(KNOWS_WALKING, '1');
    } catch {
      // See above.
    }
  }, 4000);
};

scheduleEnd();
checkActive();
