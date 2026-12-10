// Injected into the page. rules: [{keys: "이름, name, 대학교>학교명", value: "..."}]
// "섹션>키워드" only matches fields inside a block labelled with that section (고등학교 / 대학교 / 대학원 ...).
// Returns { n: filled count, hit: rule indexes that found their field, failed: rule indexes the field rejected,
//           notes: things the user must finish by hand, skipped: 0|1 }
window.__autofill = async (rules) => {
  const FIELDS = 'input, textarea, select';
  // Custom widgets built from buttons. ponytail: ARIA-based (Radix-style forms); sites with
  // unlabelled div widgets need their own selectors here.
  const GROUPS = '[role=group], fieldset', GROUP_LABEL = ':scope > label, :scope > legend, :scope > * > label';
  const DROP = 'button[role=combobox]', RADIO = '[role=radiogroup]', DATE = 'button[aria-haspopup=grid]';
  const ALL = [FIELDS, DROP, RADIO, DATE].join();
  // Only the top page and frames from the same site: a third-party (ad) iframe must not receive personal data.
  let sameSite = window.top === window;
  if (!sameSite) try { sameSite = window.top.location.origin === location.origin; } catch {}
  if (!sameSite) return { n: 0, hit: [], failed: [], skipped: document.querySelector(FIELDS) ? 1 : 0 };

  const norm = (s) => (s || '').toLowerCase().replace(/\s+/g, '');
  const plain = (s) => norm(s).replace(/\*/g, '');
  // Empty rows are kept so they hold their slot (e.g. no 전공 for 고등학교).
  // Which block of the page a bundle (one school / one job) belongs in:
  // 1. a bundle named after a block (대학교, 경력 -> "직장경력") fills that block, as if every keyword were "대학교>...";
  // 2. otherwise a block named in one of its values: "한국대학교" -> 대학교, "OO고등학교" -> 고등학교.
  //    The match ending latest wins, so "한국대학교 대학원" -> 대학원.
  // 3. otherwise it is not tied to a block.
  // ponytail: rule 2 is a naming heuristic for 학력; a school whose name hides its level needs rule 1 (rename the bundle).
  const labelsOf = (gs) => gs.map((g) => plain(g.querySelector(GROUP_LABEL)?.innerText));
  const allGroups = [...document.querySelectorAll(GROUPS)];
  const pageSections = labelsOf(allGroups).join(' ');
  const blockNames = [...new Set(labelsOf(allGroups.filter((g) => g.querySelector(GROUPS))))].filter((name) => name.length >= 3);
  const guessed = {}; // "bundle#n" -> { sec, end }
  for (const r of rules) for (const name of blockNames) {
    const at = norm(r.value).lastIndexOf(name), id = `${r.group}#${r.n}`;
    if (r.group && at >= 0 && at + name.length > (guessed[id]?.end ?? 0)) guessed[id] = { sec: name, end: at + name.length };
  }
  const parsed = rules.map((r, idx) => {
    const own = norm(r.group);
    const implied = !own ? '' : pageSections.includes(own) ? own : guessed[`${r.group}#${r.n}`]?.sec || '';
    return {
      idx, value: r.value, bundled: !!own,
      keys: r.keys.split(',').map(norm).filter(Boolean).map((id) => {
        const at = id.lastIndexOf('>');
        return { id, sec: at > 0 ? id.slice(0, at) : implied, k: id.slice(at + 1) };
      }).filter((key) => key.k),
    };
  });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // Honeypots and off-screen traps are "visible" to offsetParent; check what a person can actually see.
  const visible = (el) => {
    if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
    const b = el.getBoundingClientRect();
    return b.width > 1 && b.height > 1 && b.right + scrollX > 0 && b.bottom + scrollY > 0;
  };

  // Labels of the enclosing field groups, nearest first: ["학교명", "대학교"]. The nearest one is the field's own
  // label (the text right next to the input can be just "+82" or "검색"); the outer ones are its section.
  const groupLabels = (el) => {
    const out = [];
    for (let p = el.parentElement; p; p = p.parentElement) {
      if (!p.matches(GROUPS)) continue;
      const t = p.querySelector(GROUP_LABEL)?.innerText;
      if (t) out.push(t);
    }
    return out;
  };

  // Label-ish text around a field. ponytail: heuristic, walks up to 4 ancestors for a short text block.
  const labelOf = (el, groups) => {
    const parts = [el.getAttribute('aria-label'), el.placeholder, groups[0]];
    el.labels?.forEach((l) => parts.push(l.innerText));
    const by = el.getAttribute('aria-labelledby');
    if (by) by.split(' ').forEach((id) => parts.push(document.getElementById(id)?.innerText));
    let p = el.parentElement;
    for (let i = 0; p && i < 4; i++, p = p.parentElement) {
      if (p.querySelectorAll(ALL).length > 1) break; // reached a block shared with other fields (평점 box + 만점기준 dropdown)
      const t = p.innerText?.trim();
      if (t && t.length < 100) { parts.push(t); break; }
    }
    return norm(parts.filter(Boolean).join(' '));
  };

  // name/id are weaker evidence than a label: whole words only ("user_email" yes, "username" no), and only for
  // a field with no label at all. A labelled 학교명 box whose name is "schoolName" is not a 이름/name field.
  const attrWords = (el, label) => {
    const raw = [!label && el.name, !label && el.id, el.getAttribute('autocomplete'), ['email', 'tel'].includes(el.type) && el.type].filter(Boolean);
    const words = raw.flatMap((s) => s.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9가-힣]+/));
    return [...words, ...raw.map((s) => norm(s).replace(/[^a-z0-9가-힣]/g, ''))]; // + joined form, so "englishName" hits "englishname"
  };

  // Longest matching keyword wins, so "상세주소" beats "주소"; a section-scoped keyword beats an unscoped one.
  // Two different keywords tied for best = can't tell which field this is, skip.
  // Every row that has the winning keyword is a candidate: 1st matching field gets the 1st row, 2nd gets the 2nd, ...
  const pick = (section, test) => {
    let id = null, score = 0, tie = false;
    for (const r of parsed) for (const key of r.keys) {
      if ((key.sec && !section.includes(key.sec)) || !test(key.k)) continue;
      const sc = key.k.length + (key.sec ? 1000 : 0);
      if (sc > score) { id = key.id; score = sc; tie = false; }
      else if (sc === score && key.id !== id) tie = true;
    }
    const fits = (key) => key.id === id && (!key.sec || section.includes(key.sec)); // rows meant for another block don't queue here
    return { tie, list: tie || !id ? null : parsed.filter((r) => r.keys.some(fits)) };
  };

  // ponytail: fixed word list for "someone else's details"; make it user-editable if it misfires.
  const OTHERS = ['추천인', '보호자', '비상', '가족', '부모', 'referr', 'guardian', 'emergency'];
  const isShort = (v) => v.length <= 20 && !v.includes('\n');

  // React/Vue keep their own state; use the native setter + events so the site notices.
  const setValue = (el, v) => {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype
      : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  };

  // Search-as-you-type boxes only accept a value picked from their list: type, wait for the list, click the match.
  // Returns false when a list showed up but had nothing to pick (the site will discard the typed text).
  const choose = async (el, v) => {
    el.scrollIntoView({ block: 'center' }); // some sites don't render the list for an off-screen box
    el.focus();
    setValue(el, v);
    const want = norm(v), title = (o) => norm(o.innerText.trim().split('\n')[0]); // 2nd line is a subtitle (업종 등)
    let opts = [], sig = '', stable = 0;
    // ponytail: polls up to 3s, gives up after 2s of no list at all (plain box, e.g. email); raise if a site's search is slower
    for (let t = 0; t < 30 && stable < 3; t++) {
      await sleep(100);
      const box = document.getElementById(el.getAttribute('aria-controls')) || document;
      opts = [...box.querySelectorAll('[role=option]')].filter((o) => o.checkVisibility());
      if (opts.some((o) => title(o) === want)) break;
      const now = opts.map(title).join('|');
      stable = now && now === sig ? stable + 1 : 0;
      sig = now;
      if (!now && t >= 19) return true;
    }
    // 'Use what I typed' entry: 직접 입력하기: “값”
    const direct = (o) => /직접입력|[“"]/.test(norm(o.innerText));
    const real = opts.filter((o) => !direct(o));
    const opt = real.find((o) => title(o) === want)
      || real.filter((o) => title(o).includes(want)).sort((x, y) => title(x).length - title(y).length)[0]
      || opts.find(direct);
    if (!opt) return false;
    opt.click();
    await sleep(100);
    return true;
  };

  const optionOf = (opts, v, text = (o) => plain(o.innerText)) => opts.find((o) => text(o) === plain(v))
    || opts.filter((o) => text(o).includes(plain(v))).sort((x, y) => text(x).length - text(y).length)[0];

  // What a widget is called, and whether it already has a value. Widgets match a keyword only when it equals the
  // whole label: "졸업" must not grab the 졸업구분 dropdown, "전공" must not grab 전공계열.
  const widget = (el, groups) => {
    const own = plain(el.innerText);
    // Once set, a date button or a placeholder-named dropdown shows its value instead of its name ("입사일" becomes
    // "2023. 09"). The name is kept on the element when we fill it, so on a later pass it still takes its slot.
    // ponytail: one the user set by hand has no remembered name and is not counted.
    const named = el.dataset.autofillName;
    if (el.matches(DATE)) {
      const filled = /\d/.test(own);
      return { label: (filled ? named || '' : own) + plain(groups[0]), filled, loose: true, name: own };
    }
    if (el.matches(RADIO)) return { label: plain(groups[0]), filled: !!el.querySelector('[aria-checked=true]') };
    // A dropdown alone in its group is named by the group (졸업구분) and shows "선택" or its value.
    // One sharing a group with other fields (평점 + 만점기준) is named by its own placeholder text.
    // "Its group" is the nearest one that has a label: wrappers without one don't count (전공 holds three fields).
    let group = el.parentElement;
    while (group && !(group.matches(GROUPS) && group.querySelector(GROUP_LABEL))) group = group.parentElement;
    const alone = group && group.querySelectorAll([FIELDS, DROP].join()).length === 1;
    if (alone) return { label: plain(groups[0]), filled: !/^(선택|select|choose)?$/.test(own) };
    return named ? { label: named, filled: own !== named } : { label: own, filled: false, name: own };
  };

  const pickOption = async (el, v) => {
    el.scrollIntoView({ block: 'center' });
    el.click();
    let opt;
    for (let t = 0; t < 15 && !opt; t++) {
      await sleep(100);
      const box = document.getElementById(el.getAttribute('aria-controls'));
      opt = box && optionOf([...box.querySelectorAll('[role=option]')], v);
    }
    if (opt) opt.click();
    else if (el.getAttribute('aria-expanded') === 'true') el.click(); // nothing to pick: close it again
    await sleep(100);
    return !!opt;
  };

  // Calendar popups have a text box that takes a typed date in the shape of its placeholder ("1990.01.01", "2026. 12").
  const typeDate = async (el, v) => {
    el.scrollIntoView({ block: 'center' });
    el.click();
    await sleep(300);
    const inp = document.getElementById(el.getAttribute('aria-controls'))?.querySelector('input');
    const d = v.match(/\d+/g) || [];
    const parts = d.length > 1 ? d.map((x) => x.padStart(2, '0')) : [d[0]?.slice(0, 4), d[0]?.slice(4, 6), d[0]?.slice(6, 8)];
    if (inp && parts[0]?.length === 4) {
      let i = 0;
      inp.focus();
      setValue(inp, inp.placeholder.replace(/\d+/g, () => parts[i++] || '01'));
      inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true }));
      await sleep(300);
    }
    if (el.getAttribute('data-state') === 'open' || el.getAttribute('aria-expanded') === 'true') el.click();
    await sleep(100);
    return /\d/.test(el.innerText);
  };

  let n = 0;
  const hit = new Set(), failed = new Set();
  const skip = ['hidden', 'file', 'checkbox', 'radio', 'submit', 'button', 'password'];
  let used, lastEl, lists; // per pass, by slot: fields seen so far, the last of them, the rows queued for them
  const pass = async () => {
  used = {}; lastEl = {}; lists = {};
  // Picking from a list can make the site re-render the fields after it, so the list is re-read after each pick.
  // It can also add or remove fields before this one, so carry on from this element's new position.
  let els = [...document.querySelectorAll(ALL)];
  const seen = new WeakSet();
  for (let x = 0; x < els.length; x++) {
    const el = els[x];
    const reread = () => { els = [...document.querySelectorAll(ALL)]; if (els.includes(el)) x = els.indexOf(el); };
    if (seen.has(el)) continue;
    seen.add(el);
    if ((el.tagName === 'INPUT' && skip.includes(el.type)) || el.disabled || el.readOnly || !visible(el)) continue;
    const groups = groupLabels(el);
    const section = norm(groups.join(' '));
    const w = el.matches([DROP, RADIO, DATE].join()) && widget(el, groups);
    let list;
    if (w) list = pick(section, (k) => (w.loose ? w.label.includes(k) : w.label === k)).list;
    else {
      const label = labelOf(el, groups);
      if (OTHERS.some((x) => label.includes(x))) continue;
      const byLabel = pick(section, (k) => label.includes(k));
      if (byLabel.tie) continue;
      const words = attrWords(el, label);
      list = byLabel.list || pick(section, (k) => words.includes(k)).list;
    }
    if (!list) continue;
    // An essay box whose label merely contains a short-answer keyword ("입사 후 포부" vs 입사) is not that field.
    if (el.tagName === 'TEXTAREA' && list.every((r) => isShort(r.value))) continue;
    const slot = list.map((r) => r.idx).join();
    const i = used[slot] = (used[slot] ?? -1) + 1;
    lastEl[slot] = el; lists[slot] = list;
    // A lone loose row (이름) goes everywhere it matches; a bundle row is one school / one job, so one block only.
    const r = list.length === 1 && !list[0].bundled ? list[0] : list[i];
    if (!r) continue;
    // Already-filled fields still use up a slot, so pressing fill again after adding a block continues from there.
    const filled = w ? w.filled : el.tagName === 'SELECT' ? el.selectedIndex > 0 : el.value;
    if (filled) { hit.add(r.idx); continue; } // don't overwrite what's typed
    if (!r.value) continue;
    let ok;
    if (w) {
      if (el.matches(DATE)) ok = await typeDate(el, r.value);
      else if (el.matches(DROP)) ok = await pickOption(el, r.value);
      else {
        const radio = optionOf([...el.querySelectorAll('[role=radio]')], r.value);
        radio?.click();
        ok = !!radio;
      }
      if (ok && w.name) el.dataset.autofillName = w.name;
      reread();
    } else if (el.tagName === 'SELECT') {
      const opt = [...el.options].find((o) => norm(o.text).includes(norm(r.value)));
      if (opt) setValue(el, opt.value);
      ok = el.selectedIndex > 0;
    } else if (el.getAttribute('role') === 'combobox') {
      ok = await choose(el, r.value);
      reread();
    } else {
      setValue(el, r.value);
      ok = el.value; // the browser silently drops values a field can't take (e.g. "2020.03" in a date input)
    }
    if (!ok) { failed.add(r.idx); continue; }
    hit.add(r.idx);
    el.style.outline = '2px solid #4caf50';
    n++;
  }
  };

  // Rows still waiting after a pass (2nd job, 2nd 전공) need a block the form doesn't have yet: press the form's own
  // "add" button next to the last field of that kind, then fill again. Already-filled fields are skipped but keep
  // their slot, so the new block gets the next row.
  // ponytail: finds the button by its text (항목 추가 / 전공 추가 / Add); forms with icon-only add buttons stay manual.
  const addButton = (from, keys) => {
    const generic = /^\+?(항목)?추가(하기)?$|^\+?add(more|another|item)?$/;
    for (let p = from.parentElement; p; p = p.parentElement) {
      const btn = [...p.querySelectorAll('button, [role=button]')].find((b) => {
        const t = plain(b.innerText).replace(/[^a-z0-9가-힣+]/g, '');
        return visible(b) && (generic.test(t) || (/추가|add/.test(t) && keys.some((key) => t.includes(key.k))));
      });
      if (btn) return btn;
    }
  };
  for (let round = 0; round < 6; round++) { // ponytail: at most 5 added blocks per click of 채우기
    const before = hit.size;
    await pass();
    if (round && hit.size === before) break; // the block we added took nothing: don't keep adding
    let btn;
    for (const id of Object.keys(lists)) {
      if (!btn && lists[id].slice(used[id] + 1).some((r) => r.value)) btn = addButton(lastEl[id], lists[id][0].keys);
    }
    if (!btn) break;
    btn.scrollIntoView({ block: 'center' });
    btn.click();
    await sleep(500);
  }
  // 주소 찾기: the postcode and address boxes are read-only and only take what the form's own address search returns.
  // Press its button, search for the saved 주소, and pick the result, but only when there is no doubt which one.
  // ponytail: handles a search dialog inside the page. The Daum postcode popup lives in another site's
  // frame, which this extension is not allowed into; supporting it means asking for that host permission.
  const notes = [];
  const findAddress = async () => {
    const isAddr = (key) => /주소|address/.test(key.k) && !/상세|메일|mail|detail/.test(key.k);
    const rule = parsed.find((r) => r.value && r.keys.some(isAddr));
    const btn = rule && [...document.querySelectorAll('button, [role=button]')]
      .find((b) => visible(b) && /^(주소|우편번호)(찾기|검색)$|^(find|search)address$/.test(plain(b.innerText)));
    if (!btn) return;
    const boxes = () => { // the read-only boxes next to the button
      let area = btn.parentElement;
      while (area && !area.querySelector('input[readonly]')) area = area.parentElement;
      return area ? [...area.querySelectorAll('input[readonly]')] : [];
    };
    const done = () => {
      hit.add(rule.idx);
      for (const r of parsed) if (r.keys.some((key) => /우편번호|zip|postal/.test(key.k))) hit.add(r.idx); // comes with the address
    };
    if (boxes().length && boxes().every((b) => b.value)) return done(); // already there
    btn.scrollIntoView({ block: 'center' });
    btn.click();
    let dialog, input;
    for (let t = 0; t < 20 && !input; t++) {
      await sleep(100);
      dialog = document.querySelector('[role=dialog]');
      input = dialog?.querySelector('input[type=search], input[type=text], input:not([type])');
    }
    if (!input) { failed.add(rule.idx); return; }
    const query = rule.value.trim().replace(/([가-힣])(\d)/g, '$1 $2'); // "테헤란로305" -> "테헤란로 305"
    input.focus();
    setValue(input, query);
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true }));
    // A result is the outermost clickable thing that shows a 5-digit postcode.
    let rows = [], count = -1, stable = 0;
    for (let t = 0; t < 30 && stable < 3; t++) {
      await sleep(100);
      const cand = [...dialog.querySelectorAll('*')].filter((e) => /\d{5}/.test(e.innerText || '') && getComputedStyle(e).cursor === 'pointer');
      // A postcode of 00000 is a whole district, not an address (what a vague search like "역삼동" returns).
      rows = cand.filter((e) => !cand.some((o) => o !== e && o.contains(e)) && !/(^|\D)00000(\D|$)/.test(e.innerText));
      stable = rows.length && rows.length === count ? stable + 1 : 0;
      count = rows.length;
    }
    const exact = rows.filter((e) => norm(e.innerText).includes(norm(query)));
    const row = rows.length === 1 ? rows[0] : exact.length === 1 ? exact[0] : null;
    if (!row) {
      failed.add(rule.idx);
      notes.push('주소를 하나로 정하지 못했습니다. 열린 검색 창에서 직접 골라 주세요. (도로명과 건물번호까지 적어 두면 자동으로 들어갑니다)');
      return;
    }
    row.click();
    await sleep(400);
    if (boxes().length && !boxes().some((b) => b.value)) { failed.add(rule.idx); return; }
    for (const b of boxes()) b.style.outline = '2px solid #4caf50';
    n++;
    done();
  };
  await findAddress();

  if (!notes.length) document.activeElement?.blur?.(); // close the last suggestion list (not a dialog left open for the user)
  return { n, hit: [...hit], failed: [...failed], notes, skipped: 0 };
};
