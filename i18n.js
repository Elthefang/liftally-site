/* Site language layer: presentation only. Benchmark values and selection keys stay unchanged. */
(function (global) {
  'use strict';
  const messages = global.LIFTALLY_ZH_HANT || {};
  const supported = ['index', 'weight-class-explorer', 'website-faq'];
  const normalize = (text) => String(text).replace(/\s+/g, ' ').trim();
  const escapeRE = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const phrases = Object.entries(messages).filter(([key, value]) => key !== value && key.length > 1)
    .sort((a, b) => b[0].length - a[0].length)
    .map(([key, value]) => [new RegExp(`(^|[^A-Za-z0-9_])${escapeRE(key)}(?=$|[^A-Za-z0-9_])`, 'g'), value]);
  const rules = [
    // Stop at the sentence boundary, before any decimal values in the following copy.
    [/^Higher than approximately (\d+)% of matching historical (.+?)\.(.*)$/, (_, n, label, rest) => `約高於 ${n}% 的同條件歷史${translate(label)}。${translate(rest)}`],
    [/^Below the emitted P1 threshold for matching historical (.+?)\.(.*)$/, (_, label, rest) => `低於同條件歷史${translate(label)}的 P1 門檻。${translate(rest)}`],
    [/^Ways to reach at least P(\d+) Total$/, (_, n) => `達到總和 P${n} 的加重方式`],
    [/^Historical P(\d+) Total threshold: (.+?)\. With a (.+?) planning increment, any one option below takes your Total from (.+?) to (.+?)\.$/, (_, n, target, step, current, projected) => `歷史 P${n} 總和門檻為 ${target}。以 ${step} 為試算增量，下方任一方式可將總和由 ${current} 提高至 ${projected}。`],
    [/^([\d.<>]+)% increase in (.+)$/, (_, n, lift) => `${translate(lift)}增加 ${n}%`],
    [/^(\d+(?:\.\d+)?)x bodyweight total unlocked$/, (_, n) => `總和達到體重的 ${n} 倍`],
    [/^Add (.+?) to your total to reach P(\d+)\.$/, (_, amount, n) => `總和增加 ${amount}，可達 P${n}。`],
    [/^Y-axis ranges from percentile (\d+) to percentile (\d+)$/, (_, a, b) => `縱軸由 P${a} 至 P${b}`],
    [/^Auto-selected: (.+)\.$/, (_, source) => `自動選擇：${translate(source)}。`],
    [/^View (.+) benchmark details$/, (_, lift) => `查看${translate(lift)}比較依據`],
    [/^Back to (.+) result$/, (_, lift) => `返回${translate(lift)}成績`],
    [/^(.+) benchmark details$/, (_, lift) => `${translate(lift)}比較依據`],
    [/^Bodyweight: (.+?)(?: · Comparison class: (.+))?$/, (_, weight, group) => `體重：${weight}${group ? ` · 比較量級：${group}` : ''}`],
    [/^Approximately (\d+) out of every 100 matching historical athletes recorded a lower result \(Around P(\d+)\)\.$/, (_, n, p) => `每 100 位同條件歷史參賽者，約有 ${n} 位成績較低（約 P${p}）。`],
    [/^Not enough data: ([\d,]+) athletes; at least 50 required\.$/, (_, n) => `樣本不足：${n} 位選手，至少需要 50 位。`],
    [/^Only ([\d,]+) athletes; at least 50 required\.$/, (_, n) => `僅 ${n} 位選手，至少需要 50 位。`],
    [/^\+(.+?) to reach P(\d+)$/, (_, kg, p) => `增加 ${kg}，可達 P${p} 門檻`],
    [/^Loading lift thresholds \((\d+)\/(\d+)\)…$/, (_, n, count) => `正在載入動作門檻（${n}/${count}）…`],
    [/^Target weight \((kg|lb)\)$/, (_, unit) => `目標重量（${unit}）`],
    [/^You have already reached P(\d+)\.$/, (_, p) => `你已達到 P${p}。`],
    [/^(.+) data only covers (.+)\. Entered weights are kept\.$/, (_, event, lift) => `${translate(event)}資料僅涵蓋${translate(lift)}，已輸入的重量會保留。`],
    [/^(.+) only\. Entered weights are kept\.$/, (_, lift) => `僅比較${translate(lift)}，已輸入的重量會保留。`],
    [/^(.+) only · (.+)\. No other federation is substituted\.(.*)$/, (_, fed, testing, rest) => `僅使用 ${fed} · ${translate(testing)}，不會替換其他協會。${translate(rest)}`],
    [/^Your total is higher than about (\d+)% of matching historical meet results\.$/, (_, p) => `你的總和約高於 ${p}% 的同條件歷史賽事成績。`],
    [/^(.+)kg$/, (_, n) => /^[+−–\-\d.,\s]+$/.test(n) ? `${n} kg` : `${translate(n)}kg`],
    [/^(.+?) athletes · Minimum 50$/, (_, n) => `${n} 位選手 · 至少需要 50 位`],
    [/^available · ([\d,]+) athletes$/, (_, n) => `可比較 · ${n} 位選手`],
    [/^(.+?) recorded meets · Actual dates (\d{4}-\d\d-\d\d) to (\d{4}-\d\d-\d\d)$/, (_, n, first, last) => `${n} 場比賽 · 實際日期 ${first} 至 ${last}`]
  ];
  function translate(value) {
    const source = String(value);
    const key = normalize(source);
    if (!key || !/[A-Za-z]/.test(key)) return source;
    const padding = source.match(/^(\s*)[\s\S]*?(\s*)$/);
    if (Object.hasOwn(messages, key)) return padding[1] + messages[key] + padding[2];
    for (const [pattern, replace] of rules) if (pattern.test(key)) return padding[1] + key.replace(pattern, replace) + padding[2];
    let result = key;
    // Fixed UI phrases only; input values, identifiers, and user-authored content are excluded by the DOM adapter.
    for (const [pattern, replacement] of phrases) result = result.replace(pattern, (_, prefix) => prefix + replacement);
    const fragments = [
      [/\bAround P(\d+)\b/g, '約 P$1'], [/\bAbout P(\d+)\b/g, '約 P$1'],
      [/\b([\d,]+) athletes\b/g, '$1 位選手'], [/\b([\d,]+) recorded meets\b/g, '$1 場比賽'],
      [/\b([\d,]+) matching historical (?:lifter entries|results|entries)\b/g, '$1 筆符合條件的歷史成績'],
      [/\bActual dates\b/g, '實際日期'], [/\bComparison class\b/g, '比較量級'],
      [/\bActual federation\b/g, '實際協會'], [/\bSource:/g, '來源：'],
      [/\bCurrent:/g, '目前：'], [/\bTarget:/g, '目標：'], [/\bChange /g, '變化 '],
      [/\bclass\b/g, '量級'], [/\bcomparison\b/g, '比較'], [/\bbenchmark\b/g, '比較資料'],
      [/\bpercentile points vs current\b/g, '個百分位，相較目前'],
      [/\bpercentile\b/g, '百分位'], [/\bHistorical percentile\b/g, '歷史百分位'],
      [/\bSource data through\b/g, '資料快照日期'], [/\bSnapshot through\b/g, '資料快照日期'],
      [/\bSnapshot:/g, '資料快照：'], [/\bFilter window:/g, '篩選期間：'],
      [/\bActual meet dates\b/g, '實際比賽日期'], [/\bFrom /g, '自 '], [/\bTo /g, '至 '],
      [/\bto (?=\d)/g, '至 '], [/\bwith a lower result\b/g, '成績較低'],
      [/\bBaseline\b/g, '原始成績'], [/\bYou\b/g, '你'], [/\bCurrent\b/g, '目前'],
      [/\bNew\b/g, '新'], [/\bTotal\b/g, '總和'], [/\bTested\b/g, '藥檢組'],
      [/\bUntested\b/g, '非藥檢組'], [/\bunknown\b/g, '資訊未提供'],
      [/\bNext threshold\b/g, '下一個門檻'], [/\bPreview only\b/g, '僅供預覽'],
      [/\bSnapshot\b/g, '快照'], [/\bMinimum 50\b/g, '至少需要 50 位'],
      [/\bonly ([\d,]+)/g, '僅 $1'], [/\bkg needed\b/g, 'kg 所需增量'],
      [/\bMinimum change\b/g, '最小變化'], [/\bScenario\b/g, '試算']
    ];
    for (const [pattern, replacement] of fragments) result = result.replace(pattern, replacement);
    return padding[1] + result + padding[2];
  }
  global.LiftallyI18n = { translate, locale: 'en', supported };
  if (typeof document === 'undefined') return;
  const isZh = document.documentElement.lang.toLowerCase().startsWith('zh');
  global.LiftallyI18n.locale = isZh ? 'zh-TW' : 'en';
  const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
  const pageKey = (pathname) => {
    const path = pathname.replace(/^\/zh-hant(?=\/|$)/, '').replace(/\/$/, '').replace(/\.html$/, '');
    return path === '' || path === '/index' ? 'index' : path.slice(1);
  };
  const currentPage = pageKey(location.pathname);
  const pagePath = (key, zh) => `${zh ? '/zh-hant' : ''}/${key === 'index' ? '' : key + (local ? '.html' : '')}`;
  const skip = (element) => !element || !!element.closest('script,style,code,pre,textarea,input,[contenteditable="true"],[data-i18n-skip],[data-user-content],.snapshot-note');
  function updateLink(link) {
    if (link.hasAttribute('data-language-switch')) return;
    const raw = link.getAttribute('href');
    if (!raw || raw.startsWith('#')) return;
    let url; try { url = new URL(raw, document.baseURI); } catch (_) { return; }
    if (url.origin !== location.origin) return;
    const key = pageKey(url.pathname);
    if (supported.includes(key)) {
      url.pathname = pagePath(key, isZh);
      if (link.href !== url.href) link.href = url.href;
    } else if (['privacy','terms','app-faq','request-access','account','heroboard'].includes(key)) {
      if (isZh) link.dataset.untranslated = 'true';
      if (local) { url.pathname = `/${key}.html`; if (link.href !== url.href) link.href = url.href; }
    }
  }
  function localizeTree(root) {
    if (!root) return;
    if (root.nodeType === Node.TEXT_NODE) {
      if (isZh && !skip(root.parentElement)) { const text = translate(root.nodeValue); if (text !== root.nodeValue) root.nodeValue = text; }
      return;
    }
    if (!(root instanceof Element) && root !== document) return;
    if (root instanceof Element && skip(root)) return;
    const elements = root === document ? [document.documentElement, ...document.querySelectorAll('*')] : [root, ...root.querySelectorAll('*')];
    for (const element of elements) {
      if (skip(element)) continue;
      if (element.matches('a[href]')) updateLink(element);
      if (!isZh) continue;
      for (const attr of ['aria-label','aria-description','title','placeholder','alt']) {
        const old = element.getAttribute(attr); if (!old) continue;
        const value = translate(old); if (old !== value) element.setAttribute(attr, value);
      }
      if (element.tagName === 'OPTGROUP') {
        const value = translate(element.label); if (element.label !== value) element.label = value;
      }
      for (const node of element.childNodes) if (node.nodeType === Node.TEXT_NODE) localizeTree(node);
    }
  }
  const pendingRoots = new Set();
  let scheduled = false;
  function schedule(root) {
    pendingRoots.add(root);
    if (scheduled) return;
    scheduled = true;
    queueMicrotask(() => {
      scheduled = false;
      const roots = [...pendingRoots]; pendingRoots.clear();
      for (const node of roots) if (node.isConnected) localizeTree(node);
    });
  }
  const handoffKey = 'liftally.language-handoff.v1';
  function addSwitcher() {
    const nav = document.querySelector('.site-nav');
    if (!nav || nav.querySelector('.site-language')) return;
    const languages = document.createElement('div');
    languages.className = 'site-language'; languages.dataset.i18nSkip = '';
    languages.setAttribute('role','group'); languages.setAttribute('aria-label',isZh ? '網站語言' : 'Website language');
    for (const [zh, label] of [[false,'EN'],[true,'繁中']]) {
      const link = document.createElement('a');
      link.textContent = label; link.dataset.languageSwitch = zh ? 'zh-Hant' : 'en';
      link.lang = zh ? 'zh-Hant' : 'en';
      link.setAttribute('aria-label',zh ? '繁體中文' : 'English');
      if (zh === isZh) link.setAttribute('aria-current','true');
      const url = new URL(pagePath(currentPage, zh), location.origin); url.search = location.search; url.hash = location.hash;
      link.href = url.href;
      link.addEventListener('click', () => {
        if (zh === isZh) return;
        try {
          localStorage.setItem('liftally.language',''+(zh ? 'zh-Hant' : 'en'));
          const state = global.liftallyExplorerState?.exportState();
          if (state) sessionStorage.setItem(handoffKey,JSON.stringify({ page:currentPage,language:zh?'zh-Hant':'en',at:Date.now(),state }));
        } catch (_) { /* Storage is optional; normal language navigation remains available. */ }
      });
      languages.append(link);
    }
    const primaryLinks = nav.querySelector('.nav-links');
    if (primaryLinks) primaryLinks.after(languages);
    else nav.insertBefore(languages,nav.querySelector('.site-auth') || null);
  }
  async function restoreLanguageState() {
    if (!global.liftallyExplorerState) return;
    try {
      const saved = JSON.parse(sessionStorage.getItem(handoffKey) || 'null');
      if (!saved || saved.page !== currentPage || saved.language !== (isZh?'zh-Hant':'en') || Date.now()-saved.at>600000) return;
      sessionStorage.removeItem(handoffKey);
      await global.liftallyExplorerState.restoreState(saved.state);
      localizeTree(document);
    } catch (_) { /* Malformed or expired handoffs never change calculator defaults. */ }
  }
  function ready() {
    addSwitcher(); localizeTree(document);
    new MutationObserver((records) => {
      for (const record of records) {
        if (record.type === 'childList') for (const node of record.addedNodes) schedule(node);
        else if (record.type === 'attributes' || isZh) schedule(record.target);
      }
    }).observe(document.documentElement,{subtree:true,childList:true,characterData:isZh,attributes:true,attributeFilter:['aria-label','aria-description','title','placeholder','alt','label','href']});
    restoreLanguageState();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded',ready,{once:true}); else ready();
})(globalThis);
