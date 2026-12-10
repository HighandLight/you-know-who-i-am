// Ready-made bundles: one card per school / job. The bundle name is also the block of the form it fills.
const TEMPLATES = {
  고등학교: ['학교,학교명,school', '입학', '졸업', '졸업구분'],
  대학교: ['학교,학교명,school', '전공,major', '입학', '졸업', '평점,학점,gpa', '졸업구분'],
  대학원: ['학교,학교명,school', '전공,major', '학위구분', '입학', '졸업', '평점,학점,gpa', '졸업구분'],
  경력: ['회사,회사명,회사이름,company', '부서', '직급', '직무,직책', '입사', '퇴사', '담당업무,업무내용', '고용형태'],
};
const bundle = (group, n = 1) => TEMPLATES[group].map((keys) => ({ keys, value: '', group, n }));
const DEFAULTS = [
  ...[
    '이름,성명,name', '영문이름,영문성명,이름(영문),성명(영문),englishname', '이메일,email', '휴대폰,연락처,전화,phone,tel',
    '생년월일,birth', '주소,address', '상세주소', '우편번호,zip', 'github,깃허브', '포트폴리오,블로그,portfolio',
  ].map((keys) => ({ keys, value: '', group: '', n: 1 })),
  ...bundle('대학교'), ...bundle('경력'),
];

const rowsEl = document.getElementById('rows');
const undoEl = document.getElementById('undo');
const el = (tag, props) => Object.assign(document.createElement(tag), props);
let rules = [];
const open = new WeakSet(); // rows whose keyword editor is showing
let undo = null; // last deletion: [[index, row], ...] in ascending index order

const save = () => chrome.storage.local.set({ rules });

// A bundle (묶음) is the set of rows for one school / one job: rows sharing `group` (its name) and `n` (which one).
// It only organises the popup. fill.js still just sees the rows in order, so "2nd 회사 row -> 2nd 회사 field" holds.
// ponytail: so the 2nd job lands in the 2nd block only if every block on the page has the same fields;
// matching bundle N to page block N would need fill.js to understand repeated blocks.
const GROUP_WORDS = {
  학력: ['학교', '전공', '입학', '졸업', '학점', '평점', '학위', '만점기준', '주/야간', 'school', 'major', 'gpa'],
  경력: ['회사', '입사', '퇴사', '직급', '직무', '직책', '부서', '담당업무', '업무내용', '고용형태', 'company'],
};
const sectionOf = (keys) => { const first = keys.split(',')[0]; return first.includes('>') ? first.split('>')[0].trim() : ''; };
const guessGroup = (keys) => sectionOf(keys)
  || Object.keys(GROUP_WORDS).find((g) => GROUP_WORDS[g].some((w) => keys.toLowerCase().includes(w))) || '';

// Keep each bundle's rows next to each other, and bundles of the same name next to each other.
function tidy() {
  const out = [], done = new Set();
  for (const r of rules) {
    if (!r.group) { out.push(r); continue; }
    if (done.has(r.group)) continue;
    done.add(r.group);
    const mine = rules.filter((x) => x.group === r.group);
    for (const n of new Set(mine.map((x) => x.n))) out.push(...mine.filter((x) => x.n === n));
  }
  rules = out;
}

const focusRow = (i, sel) => rowsEl.querySelector(`[data-i="${i}"] ${sel}`)?.focus();
function remove(gone, said) {
  undo = rules.map((r, i) => [i, r]).filter(([, r]) => gone.includes(r));
  undoEl.firstElementChild.textContent = said;
  rules = rules.filter((r) => !gone.includes(r));
  save(); render();
}

// The row's name is its first keyword ("대학교>학교명" reads "대학교 › 학교명"); the rest are counted as "+2".
function setLabel(label, r) {
  const [first, ...rest] = r.keys.split(',').map((k) => k.trim()).filter(Boolean);
  // Inside a "대학교" card the "대학교 ›" prefix would only repeat the card's title.
  const shown = r.group && sectionOf(r.keys) === r.group ? first.slice(first.indexOf('>') + 1).trim() : first?.replace('>', ' › ');
  label.textContent = shown || '키워드 입력';
  label.classList.toggle('empty', !first);
  label.title = `키워드 고치기: ${r.keys}`;
  if (rest.length) label.append(el('span', { className: 'more', textContent: `+${rest.length}` }));
  return first || '이름 없는';
}

function rowEl(r, i, groups) {
  const row = el('div', { className: 'row' });
  row.dataset.i = i;
  const label = el('button', { className: 'label' });
  const name = setLabel(label, r);
  label.setAttribute('aria-expanded', open.has(r));
  label.onclick = () => { open.has(r) ? open.delete(r) : open.add(r); render(); focusRow(i, '.keys'); };
  const v = el('textarea', { value: r.value, rows: 1, placeholder: '넣을 값', ariaLabel: `${name} 값` });
  v.oninput = () => { r.value = v.value; save(); };
  const dup = el('button', { className: 'icon', textContent: '+', title: '같은 키워드로 한 줄 더 (복수전공 등)', ariaLabel: `${name} 줄 하나 더` });
  dup.onclick = () => { rules.splice(i + 1, 0, { ...r, value: '' }); save(); render(); focusRow(i + 1, 'textarea'); };
  const del = el('button', { className: 'icon del', textContent: '×', title: '삭제', ariaLabel: `${name} 줄 삭제` });
  del.onclick = () => remove([r], `‘${name}’ 줄을 지웠습니다.`);
  row.append(label, v, dup, del);
  if (open.has(r)) {
    const k = el('input', { className: 'keys', value: r.keys, placeholder: '입력칸 이름에 들어 있는 말, 쉼표로 구분 (예: 대학교>학교명, school)', ariaLabel: '키워드' });
    k.oninput = () => { r.keys = k.value; save(); setLabel(label, r); };
    // ponytail: bundles are picked from a list (existing ones, 학력, 경력, the row's own 구역); no free-text names.
    const pickGroup = el('select', { ariaLabel: '묶음', title: '이 줄이 속한 묶음' });
    for (const g of new Set(['', ...groups, ...Object.keys(GROUP_WORDS), sectionOf(r.keys)])) {
      pickGroup.append(el('option', { value: g, textContent: g ? `묶음: ${g}` : '묶음 없음', selected: g === (r.group || '') }));
    }
    pickGroup.onchange = () => {
      r.group = pickGroup.value;
      r.n = rules.findLast((x) => x !== r && x.group === r.group)?.n ?? 1; // joins that bundle's last entry
      tidy(); save(); render(); focusRow(rules.indexOf(r), 'select');
    };
    const edit = el('div', { className: 'edit' });
    edit.append(k, pickGroup);
    row.append(edit);
  }
  return row;
}

function render() {
  rowsEl.innerHTML = '';
  undoEl.hidden = !undo;
  const groups = [...new Set(rules.map((r) => r.group).filter(Boolean))];
  // Consecutive rows of the same bundle form one card; loose rows stand alone.
  const blocks = [];
  rules.forEach((r, i) => {
    const last = blocks.at(-1);
    if (r.group && last?.group === r.group && last.n === r.n) last.rows.push([r, i]);
    else blocks.push({ group: r.group, n: r.n, rows: [[r, i]] });
  });
  const count = {};
  blocks.forEach((b, bi) => {
    if (!b.group) { rowsEl.append(rowEl(...b.rows[0], groups)); return; }
    const title = `${b.group} ${count[b.group] = (count[b.group] || 0) + 1}`;
    const card = el('section', { className: 'card' });
    const head = el('h3');
    // Renaming the bundle renames it in every card. Its name is also the page block it fills (see fill.js).
    const nameEl = el('input', { value: b.group, size: Math.max(b.group.length * 2, 4), ariaLabel: '묶음 이름', title: '묶음 이름 = 지원서에서 채울 구역 이름 (예: 대학교)' });
    nameEl.onchange = () => {
      const to = nameEl.value.trim() || b.group;
      for (const r of rules) if (r.group === b.group) r.group = to;
      tidy(); save(); render();
    };
    head.append(nameEl, el('span', { textContent: count[b.group], className: 'num' }));
    const del = el('button', { className: 'icon del', textContent: '×', title: '이 묶음 전체 삭제', ariaLabel: `${title} 묶음 삭제` });
    del.onclick = () => remove(b.rows.map(([r]) => r), `‘${title}’ 묶음을 지웠습니다.`);
    head.append(del);
    card.append(head, ...b.rows.map(([r, i]) => rowEl(r, i, groups)));
    rowsEl.append(card);
    if (blocks[bi + 1]?.group === b.group) return;
    // After the last card of a bundle: one more school / job with the same rows, values empty.
    const more = el('button', { className: 'more-entry', textContent: `+ ${b.group} 하나 더` });
    more.onclick = () => {
      const at = b.rows.at(-1)[1] + 1, n = Math.max(...rules.filter((r) => r.group === b.group).map((r) => r.n)) + 1;
      rules.splice(at, 0, ...b.rows.map(([r]) => ({ keys: r.keys, value: '', group: b.group, n })));
      save(); render(); focusRow(at, 'textarea');
    };
    rowsEl.append(more);
  });
}

undoEl.lastElementChild.onclick = () => { for (const [i, r] of undo) rules.splice(i, 0, r); undo = null; save(); render(); };

// "+ 묶음 추가": a blank card from a template. A second 대학교 becomes "대학교 2".
const addBundle = document.getElementById('addBundle');
for (const g of Object.keys(TEMPLATES)) addBundle.append(el('option', { value: g, textContent: g }));
addBundle.onchange = () => {
  const g = addBundle.value, n = Math.max(0, ...rules.filter((r) => r.group === g).map((r) => r.n)) + 1;
  const fresh = bundle(g, n);
  rules.push(...fresh);
  tidy(); save(); render();
  addBundle.value = '';
  focusRow(rules.indexOf(fresh[0]), 'textarea');
};

document.getElementById('add').onclick = () => {
  const r = { keys: '', value: '', group: '', n: 1 };
  rules.push(r); open.add(r); save(); render();
  focusRow(rules.length - 1, '.keys'); // also scrolls it into view
};

const fillBtn = document.getElementById('fill');
fillBtn.onclick = async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const msg = document.getElementById('msg'), btn = fillBtn;
  btn.disabled = true;
  msg.className = '';
  msg.textContent = '채우는 중… (검색해서 고르는 칸은 몇 초 걸립니다)';
  try {
    // allFrames: some application forms live in iframes.
    await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, files: ['fill.js'] });
    const res = await chrome.scripting.executeScript({
      target: { tabId: tab.id, allFrames: true }, func: (r) => window.__autofill(r), args: [rules],
    });
    // A rule counts as placed if any frame found its field; "failed" = field found but it rejected the value.
    const out = res.map((x) => x.result).filter(Boolean);
    const hit = new Set(out.flatMap((o) => o.hit)), failed = new Set(out.flatMap((o) => o.failed));
    const n = out.reduce((a, o) => a + o.n, 0);
    const names = (keep) => rules.map((r, i) => keep(r, i) && r.keys.split(',')[0].trim()).filter(Boolean).join(', ');
    const bad = names((r, i) => failed.has(i) && !hit.has(i));
    const none = names((r, i) => r.value && !hit.has(i) && !failed.has(i));
    msg.textContent = [
      n ? `${n}칸을 채웠습니다. 제출 전에 꼭 확인하세요.` : '채운 칸이 없습니다.',
      bad && `칸이 값을 받지 않음(형식 확인): ${bad}`,
      none && `이 페이지에서 칸을 못 찾음: ${none}`,
      ...out.flatMap((o) => o.notes || []),
      out.some((o) => o.skipped) && '다른 사이트에서 불러온 프레임 안의 칸은 개인정보 보호를 위해 건너뛰었습니다.',
    ].filter(Boolean).join('\n');
  } catch (e) {
    msg.className = 'err';
    msg.textContent = '이 페이지에서는 실행할 수 없습니다.\n' + e.message;
  }
  btn.disabled = false;
};

chrome.storage.local.get('rules', (d) => {
  rules = d.rules || DEFAULTS;
  // Rows saved before bundles existed (and the defaults): sort them into bundles once, by keyword.
  if (rules.some((r) => r.group === undefined)) {
    for (const r of rules) if (r.group === undefined) { r.group = guessGroup(r.keys); r.n = 1; }
    tidy();
    if (d.rules) save();
  }
  render();
});
