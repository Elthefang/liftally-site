/* Shared WOT editor. Normal mode keeps a local draft; admin mode delegates private
   persistence and publication to its authenticated controller. No App exercise library is read. */
(() => {
  'use strict';
  const adminEditor = document.documentElement.dataset.adminWot === 'true';
  const DRAFT_KEY = 'liftally.web.wotPlanner.draft.v1';
  const IMPORT_KEY = 'liftally.web.wotPlanner.importedSources.v1';
  const VIEW_KEY = adminEditor ? 'liftally.web.adminWOT.view.v1' : 'liftally.web.wotPlanner.view.v1';
  const $ = id => document.getElementById(id);
  const escape = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const copy = value => JSON.parse(JSON.stringify(value));
  const id = () => crypto.randomUUID();
  const makeDay = number => ({id:id(),dayNumber:number,name:`Day ${number}`,exercises:[]});
  const makePlan = () => ({planID:id(),name:'New Plan',days:[1,2,3].map(makeDay)});
  const makeExercise = name => ({id:id(),exerciseName:name,targetSets:null,targetReps:null,targetRepsMin:null,targetRepsMax:null,repPrescriptionType:null,targetRepsBySet:null});
  let plan = makePlan(), baseline = copy(plan), savedAt = null, lastRaw = null, sharingSaved = false;
  const suggestionGroups = [['all','All'],['chest','Chest'],['back','Back'],['legs','Legs'],['hamstrings','Hamstrings'],['arms','Arms'],['shoulders','Shoulders'],['core','Core']];
  let suggestionGroup = 'all';
  let suggestions = [], suggestionState = 'loading', detailed = adminEditor, reorderMode = false;
  let preferredDay = plan.days[0].id, activeDrag = null, touchDrag = null, dragGhost = null;
  let dragFrame = 0, suppressClickUntil = 0, toastTimer, restoreFocus = null, sheetSubmit = null, daySearch = null;
  const sheet = $('sheet');
  let saveFeedback=null;
  let linkCreating=false,importRequest=0,importController=null,importedSnapshot=null,createdShare=null,importedShareID=null;
  let importedSources=[];const expandedImportGroups=new Set(),expandedImportSources=new Set();
  const linkTools=()=>import('./wot-planner-links.js?v=20261210-1');
  const icons = {
    search:'<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/></svg>',
    eye:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></svg>',
    eyeOff:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m3 3 18 18M10 5.2 12 5c6.5 0 10 7 10 7a22 22 0 0 1-3 3.8M6.3 6.3A22 22 0 0 0 2 12s3.5 7 10 7a12 12 0 0 0 5-1.1M10 10a3 3 0 0 0 4 4"/></svg>'
  };
  const isDirty = () => JSON.stringify(plan) !== JSON.stringify(baseline);
  const dayById = dayID => plan.days.find(day => day.id === dayID);
  const exerciseById = exerciseID => {
    for (const day of plan.days) { const exercise = day.exercises.find(x => x.id === exerciseID); if (exercise) return {day,exercise}; }
    return null;
  };
  const normalName = name => name.trim().toLocaleLowerCase();
  function announce(text) { $('announcement').textContent = text; }
  function toast(text) { clearTimeout(toastTimer); $('toast').textContent = text; $('toast').hidden = false; toastTimer = setTimeout(() => { $('toast').hidden = true; }, 2600); announce(text); }
  function notice(text) { $('notice').textContent = text; $('notice').hidden = !text; }
  function focusElement(target) { const element = typeof target === 'string' ? $(target) : target; if (element?.isConnected) element.focus({preventScroll:true}); }
  function validatePlan(value) {
    if (!value || typeof value !== 'object' || typeof value.planID !== 'string' || typeof value.name !== 'string' || value.name.length > 80) return false;
    if (!Array.isArray(value.days) || value.days.length < 1 || value.days.length > 7) return false;
    const identities = new Set([value.planID]);
    let total = 0;
    for (const day of value.days) {
      if (!day || typeof day.id !== 'string' || identities.has(day.id) || typeof day.name !== 'string' || !day.name.trim() || day.name.length > 60 || !Array.isArray(day.exercises) || day.exercises.length > 50) return false;
      identities.add(day.id); total += day.exercises.length;
      for (const exercise of day.exercises) {
        if (!exercise || typeof exercise.id !== 'string' || identities.has(exercise.id) || typeof exercise.exerciseName !== 'string' || !exercise.exerciseName.trim() || exercise.exerciseName.length > 120) return false;
        identities.add(exercise.id);
        const sets = exercise.targetSets;
        if (sets !== null && (!Number.isInteger(sets) || sets < 1 || sets > 20)) return false;
        const validRep = n => Number.isInteger(n) && n >= 1 && n <= 100;
        if (exercise.repPrescriptionType === null) {
          if (exercise.targetReps !== null || exercise.targetRepsMin !== null || exercise.targetRepsMax !== null || exercise.targetRepsBySet !== null) return false;
        } else if (exercise.repPrescriptionType === 'fixed') {
          if (!validRep(exercise.targetReps) || exercise.targetRepsMin !== null || exercise.targetRepsMax !== null || exercise.targetRepsBySet !== null) return false;
        } else if (exercise.repPrescriptionType === 'range') {
          if (!validRep(exercise.targetRepsMin) || !validRep(exercise.targetRepsMax) || exercise.targetRepsMin > exercise.targetRepsMax || exercise.targetReps !== null || exercise.targetRepsBySet !== null) return false;
        } else if (exercise.repPrescriptionType === 'perSet') {
          if (!Array.isArray(exercise.targetRepsBySet) || !sets || exercise.targetRepsBySet.length !== sets || !exercise.targetRepsBySet.every(validRep) || exercise.targetReps !== null || exercise.targetRepsMin !== null || exercise.targetRepsMax !== null) return false;
        } else return false;
      }
    }
    return total <= 100;
  }
  function readSaved(raw) {
    const parsed = JSON.parse(raw);
    if (parsed?.schemaVersion !== 1 || !validatePlan(parsed.plan) || !parsed.plan.name.trim() || typeof parsed.savedAt !== 'string' || !Number.isFinite(Date.parse(parsed.savedAt))) throw Error('Invalid saved draft');
    return {plan:parsed.plan,savedAt:parsed.savedAt};
  }
  function loadDraft() {
    try {
      lastRaw = localStorage.getItem(DRAFT_KEY);
      if (lastRaw) { const saved = readSaved(lastRaw); plan = copy(saved.plan); baseline = copy(plan); savedAt = saved.savedAt;sharingSaved=true; preferredDay = plan.days[0].id; }
    } catch (_) {
      notice(lastRaw ? 'Your saved draft could not be opened. It will only be replaced if you save a new draft.' : 'Local storage is unavailable. Your changes will stay on this page, but cannot be saved yet.');
    }
    try { detailed = localStorage.getItem(VIEW_KEY) === 'detailed'; } catch (_) { /* View preference is optional. */ }
  }
  function targets(exercise) {
    let reps = '';
    if (exercise.repPrescriptionType === 'fixed') reps = String(exercise.targetReps);
    if (exercise.repPrescriptionType === 'range') reps = `${exercise.targetRepsMin}–${exercise.targetRepsMax}`;
    if (exercise.repPrescriptionType === 'perSet') reps = exercise.targetRepsBySet.join('/');
    if (exercise.targetSets && reps) return `${exercise.targetSets} × ${reps}`;
    if (exercise.targetSets) return `${exercise.targetSets} sets`;
    if (reps) return `${reps} reps`;
    return '';
  }
  function isShareReady(){return Boolean(sharingSaved&&savedAt&&!isDirty()&&!reorderMode&&plan.name.trim()&&plan.days.some(day=>day.exercises.length));}
  function updateStatus() {
    const dirty = isDirty();
    if(!saveFeedback)$('save').textContent = reorderMode ? 'Done' : 'Save draft';
    $('save').disabled = Boolean(saveFeedback)||(!reorderMode && !dirty && (adminEditor?sharingSaved:!isShareReady()));
    const shareRow=$('createLink')?.closest('.create-link-row');if(shareRow)shareRow.hidden=!isShareReady();
    $('pageTitle').textContent = reorderMode ? 'Change Order' : 'Plan Week';
    $('dirtyState').textContent = dirty ? 'Unsaved changes' : '';
    $('storageStatus').textContent = savedAt ? `Saved on this device · ${new Intl.DateTimeFormat('en',{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}).format(new Date(savedAt))}` : 'No saved draft yet';
    $('reorderHint').hidden = !reorderMode;
    $('planName').disabled = reorderMode;
  }
  function renderDays() {
    $('days').innerHTML = plan.days.map((day,index) => {
      const exercises = day.exercises.map(exercise => {
        const summary = targets(exercise);
        return `<div class="exercise-chip" data-exercise="${escape(exercise.id)}" data-drag="exercise" data-hold-chip draggable="false">
          <button id="exercise-${escape(exercise.id)}" class="exercise-main" type="button" aria-keyshortcuts="Shift+Enter" aria-describedby="chipGestureHelp" data-action="edit-exercise" data-id="${escape(exercise.id)}" aria-label="Edit ${escape(exercise.exerciseName)}${summary ? ', '+escape(summary) : ', targets not set'}" title="${escape(exercise.exerciseName)} — Tap to edit; hold to drag; Shift+Enter to move" ${reorderMode ? 'disabled' : ''}>
            <span class="exercise-name">${escape(exercise.exerciseName)}</span>${detailed ? `<span class="target-summary">${escape(summary || 'Not set').replaceAll('/', '/<wbr>')}</span>` : ''}
          </button></div>`;
      }).join('');
      return `<article class="day-card" data-day="${escape(day.id)}" ${reorderMode ? 'data-drag="day" draggable="true"' : ''} aria-label="${escape(day.name)}, ${day.exercises.length} exercises">
        <div class="day-heading"><h2 title="${escape(day.name)}">${escape(day.name)}</h2>${reorderMode
          ? `<button type="button" class="drag-handle day-grip" data-grab="day" aria-label="Reorder ${escape(day.name)}" title="Drag to reorder">☰</button>`
          : `<button id="day-menu-${escape(day.id)}" type="button" class="day-menu" data-action="day-menu" data-id="${escape(day.id)}" aria-label="Actions for ${escape(day.name)}" aria-haspopup="dialog">···</button>`}</div>
        <div class="exercise-list" aria-label="Exercises in ${escape(day.name)}">${exercises}<button id="day-drop-${escape(day.id)}" class="drop-slot" type="button" data-action="day-search" data-id="${escape(day.id)}" data-end-slot aria-label="Add exercise to ${escape(day.name)}" ${reorderMode?'disabled':''}>Drop here</button></div>
        ${day.exercises.length&&!reorderMode?`<button id="day-search-${escape(day.id)}" class="day-add-exercise" type="button" data-action="day-search" data-id="${escape(day.id)}" data-end-slot>＋ Add exercise<span class="sr-only"> to ${escape(day.name)}</span></button>`:''}
        ${reorderMode ? `<div class="reorder-controls"><button type="button" data-action="day-earlier" data-id="${escape(day.id)}" aria-label="Move ${escape(day.name)} earlier" ${index === 0 ? 'disabled' : ''}>←</button><button type="button" data-action="day-later" data-id="${escape(day.id)}" aria-label="Move ${escape(day.name)} later" ${index === plan.days.length-1 ? 'disabled' : ''}>→</button></div>` : ''}
      </article>`;
    }).join('') + (!reorderMode ? `<button id="addDay" type="button" class="add-day" data-action="add-day" ${plan.days.length >= 7 ? 'disabled' : ''} aria-label="${plan.days.length >= 7 ? 'Maximum of seven training days reached' : 'Add training day'}"><span class="plus" aria-hidden="true">+</span><span>${plan.days.length >= 7 ? '7 day limit' : 'Add day'}</span></button>` : '');
  }
  function renderSuggestions() {
    $('suggestionGroups').hidden = suggestionState !== 'ready';
    $('suggestionGroups').querySelectorAll('button').forEach(button => {button.setAttribute('aria-pressed', String(button.dataset.group === suggestionGroup));button.disabled=reorderMode;button.draggable=false;});
    const groupLabel = suggestionGroups.find(([key]) => key === suggestionGroup)[1];
    $('search').placeholder = suggestionGroup === 'all' ? 'Search all suggestions' : `Search ${groupLabel.toLowerCase()}`;
    $('search').setAttribute('aria-label', $('search').placeholder);
    if (suggestionState === 'loading') { $('suggestions').innerHTML = '<p class="empty-search">Loading suggestions…</p>'; return; }
    if (suggestionState === 'error') { $('suggestions').innerHTML = '<p class="empty-search">Suggestions could not be loaded.<button type="button" class="retry" data-action="retry-suggestions">Retry</button></p>'; return; }
    const query = $('search').value.trim().toLocaleLowerCase();
    const planned = new Set(plan.days.flatMap(day => day.exercises.map(exercise => normalName(exercise.exerciseName))));
    const matching = suggestions.filter(exercise => (suggestionGroup === 'all' || exercise.group === suggestionGroup) && (exercise.name.toLocaleLowerCase().includes(query) || suggestionGroups.find(([key]) => key === exercise.group)[1].toLocaleLowerCase().includes(query)));
    $('suggestionCount').textContent = `${matching.length} ${matching.length === 1 ? 'suggestion' : 'suggestions'} in ${groupLabel.toLowerCase()}`;
    $('suggestions').innerHTML = matching.map(exercise => `<div class="suggestion-chip ${planned.has(normalName(exercise.name)) ? 'planned' : ''}" data-drag="suggestion" data-hold-chip data-suggestion="${escape(exercise.id)}" draggable="false"><button id="suggestion-${escape(exercise.id)}" class="suggestion-add" type="button" aria-keyshortcuts="Shift+Enter" aria-describedby="chipGestureHelp" data-action="add-suggestion" data-id="${escape(exercise.id)}" aria-label="Add ${escape(exercise.name)} to a day${planned.has(normalName(exercise.name)) ? ', already in this plan' : ''}" ${reorderMode ? 'disabled' : ''}>${escape(exercise.name)}</button></div>`).join('') || '<p class="empty-search">No matches in this group. Try All, another search, or add an exercise from a day card.</p>';
  }
  function render() {
    const oldScroll = $('days').scrollLeft;
    $('planner').classList.toggle('detailed',detailed);
    $('planner').classList.toggle('reorder-mode',reorderMode);
    if (document.activeElement !== $('planName')) $('planName').value = plan.name;
    $('viewToggle').innerHTML = detailed ? icons.eye : icons.eyeOff;
    $('viewToggle').setAttribute('aria-pressed',String(detailed));
    $('viewToggle').setAttribute('aria-label',detailed ? 'Show compact plan' : 'Show detailed plan');
    $('viewToggle').title = detailed ? 'Show compact plan' : 'Show detailed plan';
    renderDays(); renderSuggestions(); renderImportedGroups(); updateStatus(); if(daySearch&&sheet.open)renderDaySearch(); $('days').scrollLeft = oldScroll;
    if(adminEditor)window.dispatchEvent(new Event('liftally-admin-editor-change'));
  }
  function mutate(change,message,focus) {
    cancelSaveFeedback();
    const next = copy(plan); change(next);
    next.days.forEach((day,index) => { day.dayNumber = index+1; });
    if (!validatePlan(next)) { toast('This plan can have up to 7 days, 50 exercises per day and 100 exercises in total.'); return false; }
    plan = next; render(); if (message) toast(message); if (focus) focusElement(focus); return true;
  }
  function openSheet(title,body,options = {}) {
    cancelSaveFeedback();
    const previousFocus = document.activeElement;daySearch=null;
    if (sheet.open) sheet.close();
    restoreFocus = options.returnFocus || previousFocus;
    sheetSubmit = options.submit || null;
    sheet.innerHTML = `<form id="sheetForm" class="sheet-content ${escape(options.className||'')}" novalidate>${options.decoration||''}<h2 id="sheetTitle">${escape(title)}</h2>${body}</form>`;
    sheet.showModal();
  }
  function closeSheet(focus) {
    if(linkCreating)return;
    if (focus) restoreFocus = focus;
    if (sheet.open) sheet.close();
    else { focusElement(restoreFocus); restoreFocus = null; }
  }
  const actions = (label='Save',danger=false) => `<div class="sheet-actions"><button class="button" type="button" data-close>Cancel</button><button class="button ${danger ? 'danger' : 'primary'}" type="submit">${label}</button></div>`;
  function confirmAction(title,text,label,onConfirm) {
    openSheet(title,`<p>${escape(text)}</p><div class="sheet-actions"><button type="button" class="button" data-close autofocus>Keep editing</button><button type="submit" class="button danger">${escape(label)}</button></div>`,{submit:() => { closeSheet(); onConfirm(); }});
  }
  sheet.addEventListener('cancel',event=>{if(linkCreating)event.preventDefault();});
  sheet.addEventListener('submit',event => { event.preventDefault(); sheetSubmit?.(event); });
  sheet.addEventListener('click',event => { if (event.target.closest('[data-close]')) closeSheet(); if (event.target === sheet) { const r=sheet.getBoundingClientRect(); if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom) closeSheet(); } });
  sheet.addEventListener('close',() => { if (!sheet.open) {cancelSaveFeedback();daySearch=null;focusElement(restoreFocus); restoreFocus = null; } });
  function revealDay(dayID) {
    const card=[...$('days').children].find(element=>element.dataset.day===dayID);
    card?.scrollIntoView({block:'nearest',inline:'nearest',behavior:'auto'});
  }
  function addExercise(name,dayID) {
    const day = dayById(dayID); if (!day) return false;
    const exercise = makeExercise(name);
    if (mutate(next => next.days.find(x=>x.id===dayID).exercises.push(exercise),`${name} added to ${day.name}`)) { preferredDay = dayID; revealDay(dayID); closeSheet(`exercise-${exercise.id}`); return true; }
    return false;
  }
  function chooseDay(title,onChoose,returnFocus) {
    openSheet(title,`<div class="button-list">${plan.days.map(day=>`<button type="button" class="button" data-choose-day="${escape(day.id)}">${escape(day.name)}</button>`).join('')}</div><div class="sheet-actions"><button type="button" class="button" data-close>Cancel</button></div>`,{returnFocus});
    sheet.querySelectorAll('[data-choose-day]').forEach(button => button.addEventListener('click',()=>onChoose(button.dataset.chooseDay)));
  }
  function addSuggestion(suggestionID) {
    const exercise = suggestions.find(x=>x.id===suggestionID); if(!exercise) return;
    chooseDay(`Add ${exercise.name} to`,dayID=>addExercise(exercise.name,dayID),`suggestion-${suggestionID}`);
  }
  function searchName(value){return String(value).normalize('NFKC').trim().replace(/\s+/g,' ').toLocaleLowerCase();}
  function daySearchCandidates(){
    const candidates=[],seen=new Set();
    const append=entry=>{const key=searchName(entry.name),prescription=JSON.stringify([entry.exercise?.targetSets,entry.exercise?.targetReps,entry.exercise?.targetRepsMin,entry.exercise?.targetRepsMax,entry.exercise?.targetRepsBySet]);const identity=entry.importKey||`${key}:${prescription}`;if(seen.has(identity))return;seen.add(identity);candidates.push({...entry,nameKey:key});};
    for(const source of importedSources)source.snapshot.days.forEach((day,index)=>day.exercises.forEach((exercise,i)=>append({name:exercise.exerciseName,kind:'imported',importKey:`${source.shareID}:${index}:${i}`,exercise,origin:`${source.snapshot.name} · ${day.name}`})));
    for(const day of plan.days)for(const exercise of day.exercises){
      const original=exercise.sourceExerciseKey?sourceItem(exercise.sourceExerciseKey):null;
      if(original&&searchName(original.name)===searchName(exercise.exerciseName)&&targets(original.exercises[0].exercise)===targets(exercise))continue;
      append({name:exercise.exerciseName,kind:'planned',exercise,origin:`This plan · ${day.name}`});
    }
    for(const suggestion of suggestions){if(candidates.some(x=>x.nameKey===searchName(suggestion.name)))continue;append({name:suggestion.name,kind:'suggested',origin:'Suggested exercise'});}
    return candidates;
  }
  function daySearchOptions(query,dayID){
    const key=searchName(query),day=dayById(dayID),candidates=daySearchCandidates(),hasCapacity=Boolean(day&&day.exercises.length<50&&plan.days.reduce((n,d)=>n+d.exercises.length,0)<100);
    const matches=candidates.filter(x=>!key||x.nameKey.includes(key)).map((entry,index)=>({...entry,order:index,already:day?.exercises.some(x=>searchName(x.exerciseName)===entry.nameKey)===true}));
    matches.sort((a,b)=>Number(b.nameKey===key)-Number(a.nameKey===key)||Number(b.nameKey.startsWith(key))-Number(a.nameKey.startsWith(key))||a.order-b.order);
    return {matches:day?matches.slice(0,30):[],hasCapacity,canCreate:Boolean(hasCapacity&&key&&query.normalize('NFKC').trim().replace(/\s+/g,' ').length<=120&&matches.length===0&&suggestionState==='ready'),hasDay:Boolean(day),loading:suggestionState==='loading',failed:suggestionState==='error'};
  }
  function renderDaySearch(){
    if(!daySearch||!$('dayExerciseSearch'))return;
    const query=$('dayExerciseSearch').value,options=daySearchOptions(query,daySearch.dayID),day=dayById(daySearch.dayID);daySearch.results=options.matches;
    $('daySearchResults').innerHTML=options.matches.map((entry,index)=>`<button id="day-search-result-${index}" class="day-search-result${entry.already?' is-present':''}" type="button" data-day-search-result="${index}" ${options.hasCapacity?'':'disabled'}><span class="day-search-result-copy"><strong>${escape(entry.name)}</strong><span>${escape(entry.origin)}${entry.exercise&&targets(entry.exercise)?' · '+escape(targets(entry.exercise)):''}</span>${entry.already?`<span>Already in ${escape(day.name)}</span>`:''}</span><span class="day-search-result-action">${entry.already?'Add another':'Add'}</span></button>`).join('');
    $('daySearchResults').querySelectorAll('[data-day-search-result]').forEach(button=>button.addEventListener('click',()=>applyDaySearchResult(Number(button.dataset.daySearchResult))));
    const message=!options.hasDay?'This training day is no longer available.':!options.hasCapacity?(day.exercises.length>=50?'This day has reached the 50-exercise limit.':'This plan has reached the 100-exercise limit.'):query.normalize('NFKC').trim().replace(/\s+/g,' ').length>120?'Use up to 120 characters.':options.loading?'Loading suggested exercises…':options.failed?'Suggested exercises could not be loaded. Retry before adding a custom exercise.':options.matches.length?'':query.trim()?'No matching exercises.':'';
    $('daySearchStatus').textContent=message;$('daySearchRetry').hidden=!options.failed;
    $('addDayCustom').hidden=!options.canCreate;$('addDayCustom').textContent=options.canCreate?`Add “${query.trim().replace(/\s+/g,' ')}”`:'';
  }
  function applyDaySearchResult(index){
    const current=daySearch,entry=current?.results[index];if(!entry||!dayById(current.dayID))return;if(!daySearchOptions('',current.dayID).hasCapacity){renderDaySearch();return;}
    if(entry.kind==='imported'){addImportedItem(entry.importKey,{kind:'exercise',dayID:current.dayID});return;}
    if(entry.kind==='suggested'){addExercise(entry.name,current.dayID);return;}
    const exercise={...copy(entry.exercise),id:id()};
    if(mutate(next=>next.days.find(x=>x.id===current.dayID).exercises.push(exercise),`${exercise.exerciseName} added to ${dayById(current.dayID).name}`)){preferredDay=current.dayID;revealDay(current.dayID);closeSheet(`exercise-${exercise.id}`);}
  }
  function submitDaySearch(){
    if(!daySearch)return;
    const query=$('dayExerciseSearch').value,options=daySearchOptions(query,daySearch.dayID);
    if(!options.hasCapacity){renderDaySearch();return;}
    if(options.canCreate){addExercise(query.normalize('NFKC').trim().replace(/\s+/g,' '),daySearch.dayID);return;}
    if(searchName(query)&&options.matches.length===1&&!options.matches[0].already){daySearch.results=options.matches;applyDaySearchResult(0);return;}
    if(options.matches.length)focusElement('day-search-result-0');else renderDaySearch();
  }
  function openDaySearch(dayID,returnFocus){
    const day=dayById(dayID);if(!day||reorderMode)return;preferredDay=dayID;
    openSheet(`Add to ${day.name}`,`<label class="sr-only" for="dayExerciseSearch">Search exercises</label><input id="dayExerciseSearch" type="search" maxlength="120" autocomplete="off" autocapitalize="none" placeholder="Search exercises" enterkeyhint="search" autofocus><div id="daySearchResults" class="day-search-results" role="group" aria-label="Matching exercises"></div><p id="daySearchStatus" class="day-search-status" role="status"></p><button id="daySearchRetry" class="button" type="button" hidden>Retry suggestions</button><div class="sheet-actions"><button class="button" type="button" data-close>Cancel</button><button id="addDayCustom" class="button primary" type="submit" hidden></button></div>`,{returnFocus,submit:submitDaySearch});
    daySearch={dayID,results:[]};
    $('dayExerciseSearch').addEventListener('input',renderDaySearch);
    $('dayExerciseSearch').addEventListener('keydown',event=>{if(event.key==='ArrowDown'&&daySearch.results.length){event.preventDefault();focusElement('day-search-result-0');}});
    $('daySearchResults').addEventListener('keydown',event=>{if(!['ArrowDown','ArrowUp'].includes(event.key))return;const index=Number(event.target.closest('[data-day-search-result]')?.dataset.daySearchResult);if(!Number.isInteger(index))return;event.preventDefault();const next=index+(event.key==='ArrowDown'?1:-1);if(next<0)$('dayExerciseSearch').focus();else focusElement(`day-search-result-${Math.min(next,daySearch.results.length-1)}`);});
    $('daySearchRetry').addEventListener('click',()=>loadSuggestions());renderDaySearch();
    // Keep focus synchronous with the user gesture so mobile browsers can open the keyboard.
    $('dayExerciseSearch').focus();
  }

  function exerciseEditor(exerciseID) {
    const found=exerciseById(exerciseID); if(!found) return;
    const {day,exercise}=found; preferredDay=day.id;
    const reps=exercise.repPrescriptionType==='fixed' ? String(exercise.targetReps) : exercise.repPrescriptionType==='range' ? `${exercise.targetRepsMin}-${exercise.targetRepsMax}` : exercise.repPrescriptionType==='perSet' ? exercise.targetRepsBySet.join('/') : '';
    openSheet(exercise.exerciseName,`<div class="field-row"><div class="field target-field"><label for="targetSets">Sets</label><input id="targetSets" inputmode="numeric" value="${exercise.targetSets ?? ''}" placeholder="Not set" aria-describedby="setsHelp setsError"><p id="setsHelp" class="field-help target-input-help">Enter 1–20 sets, or leave blank.</p><p id="setsError" class="field-error spaced-top" hidden></p></div><div class="field target-field"><label for="targetReps">Reps</label><input id="targetReps" inputmode="text" value="${escape(reps)}" placeholder="Not set" aria-describedby="repsHelp repsError"><p id="repsHelp" class="field-help target-input-help">Leave targets blank, or enter reps like 8, 8–12, or 12/10/8 for each set.</p><p id="repsError" class="field-error spaced-top" hidden></p></div></div>${actions('Save targets')}`,{returnFocus:`exercise-${exerciseID}`,submit:()=>{
      const parsed=parseTargets($('targetSets').value,$('targetReps').value);
      for (const [field,error] of [['Sets',parsed.setsError],['Reps',parsed.repsError]]) {
        $(`target${field}`).setAttribute('aria-invalid',String(!!error)); $(`${field.toLowerCase()}Error`).textContent=error||''; $(`${field.toLowerCase()}Error`).hidden=!error;
      }
      if (parsed.setsError || parsed.repsError) { (parsed.setsError?$('targetSets'):$('targetReps')).focus(); return; }
      if(mutate(next=>{const target=next.days.flatMap(x=>x.exercises).find(x=>x.id===exerciseID);Object.assign(target,parsed.value);},'Exercise targets updated')) closeSheet(`exercise-${exerciseID}`);
    }});
  }
  function parseTargets(setsText,repsText) {
    const sets=setsText.trim(),reps=repsText.trim();
    const result={value:{targetSets:null,targetReps:null,targetRepsMin:null,targetRepsMax:null,repPrescriptionType:null,targetRepsBySet:null}};
    if(sets){if(!/^\d+$/.test(sets)||Number(sets)<1||Number(sets)>20) result.setsError='Use a whole number from 1 to 20, or leave blank.';else result.value.targetSets=Number(sets);}
    if(reps){
      const valid=n=>Number.isInteger(n)&&n>=1&&n<=100;
      if(/^\d+$/.test(reps)&&valid(Number(reps)))Object.assign(result.value,{targetReps:Number(reps),repPrescriptionType:'fixed'});
      else if(/^\d+\s*[-–]\s*\d+$/.test(reps)){
        const [min,max]=reps.split(/[-–]/).map(Number);
        if(valid(min)&&valid(max)&&min<=max)Object.assign(result.value,{targetRepsMin:min,targetRepsMax:max,repPrescriptionType:'range'});
        else result.repsError='Use an ascending range from 1 to 100, like 8–12.';
      }else if(/^\d+(?:\s*\/\s*\d+)+$/.test(reps)){
        const values=reps.split('/').map(Number);
        if(!values.every(valid))result.repsError='Each set needs 1 to 100 reps.';
        else if(!result.value.targetSets||values.length!==result.value.targetSets)result.repsError='Enter one rep value for each set. The count must match Sets.';
        else Object.assign(result.value,{targetRepsBySet:values,repPrescriptionType:'perSet'});
      }else result.repsError='Use 1–100 reps, a range like 8–12, or a list like 12/10/8.';
    }
    return result;
  }
  function removeExercise(exerciseID) {
    const found=exerciseById(exerciseID);if(!found)return;
    const dayID=found.day.id,name=found.exercise.exerciseName;
    if(mutate(next=>{const day=next.days.find(x=>x.id===dayID);day.exercises=day.exercises.filter(x=>x.id!==exerciseID);},`${name} removed`))closeSheet(`day-menu-${dayID}`);
  }
  function moveExercise(exerciseID,dayID,anchorID,after) {
    const found=exerciseById(exerciseID),destination=dayById(dayID);if(!found||!destination||anchorID===exerciseID)return;
    const moved=copy(found.exercise);
    if(mutate(next=>{
      next.days.forEach(day=>{day.exercises=day.exercises.filter(x=>x.id!==exerciseID);});
      const to=next.days.find(x=>x.id===dayID),anchor=anchorID?to.exercises.findIndex(x=>x.id===anchorID):-1;
      to.exercises.splice(anchor<0?to.exercises.length:anchor+(after?1:0),0,moved);
    },`${moved.exerciseName} moved to ${destination.name}`)) { preferredDay=dayID;revealDay(dayID);closeSheet(`exercise-${exerciseID}`);focusElement(`exercise-${exerciseID}`); }
  }
  function dayMenu(dayID) {
    const day=dayById(dayID);if(!day)return;preferredDay=dayID;
    openSheet(day.name,`<div class="button-list"><button type="button" class="button" id="renameDay">Rename day</button><button type="button" class="button" id="changeOrder">Change order</button><button type="button" class="button danger" id="deleteDay" ${plan.days.length===1?'disabled':''}>Delete day</button></div><div class="sheet-actions"><button type="button" class="button" data-close>Close</button></div>`,{returnFocus:`day-menu-${dayID}`});
    $('renameDay').onclick=()=>renameDay(dayID);
    $('changeOrder').onclick=()=>{reorderMode=true;closeSheet('save');render();focusElement('save');};
    $('deleteDay').onclick=()=>confirmAction(`Delete ${day.name}?`,'This day and its exercises will be removed from your draft.','Delete day',()=>{mutate(next=>{next.days=next.days.filter(x=>x.id!==dayID);},'Training day deleted');focusElement('addDay');});
  }
  function renameDay(dayID) {
    const day=dayById(dayID);if(!day)return;
    openSheet('Rename day',`<div class="field"><label for="dayName">Day name</label><input id="dayName" value="${escape(day.name)}" maxlength="60" autocomplete="off" autofocus></div><p id="dayError" class="field-error" role="alert" hidden></p>${actions()}`,{returnFocus:`day-menu-${dayID}`,submit:()=>{
      const name=$('dayName').value.trim();if(!name){$('dayError').textContent='Enter a day name.';$('dayError').hidden=false;$('dayName').focus();return;}
      mutate(next=>{next.days.find(x=>x.id===dayID).name=name;},'Day renamed');closeSheet(`day-menu-${dayID}`);
    }});
  }
  function addDay() {
    if(plan.days.length>=7)return;
    const day=makeDay(plan.days.length+1);
    mutate(next=>next.days.push(day),'Training day added');preferredDay=day.id;
    const card=[...$('days').children].find(x=>x.dataset.day===day.id);card?.scrollIntoView({block:'nearest',inline:'end',behavior:'auto'});focusElement(`day-menu-${day.id}`);
  }
  function moveDay(dayID,index) {
    const source=plan.days.findIndex(x=>x.id===dayID);if(source<0)return;
    const destination=Math.max(0,Math.min(plan.days.length-1,index));if(source===destination)return;
    mutate(next=>{const [day]=next.days.splice(source,1);next.days.splice(destination,0,day);},'Training day order updated');
    const control=$('days').querySelector(`[data-id="${CSS.escape(dayID)}"]`);control?.focus({preventScroll:true});
  }
  function cancelSaveFeedback() {
    const current=saveFeedback;if(!current)return;
    saveFeedback=null;clearTimeout(current.timer);
    current.element.removeEventListener('animationend',current.onEnd);
    current.element.classList.remove('is-animating');updateStatus();
  }
  function startSaveFeedback() {
    cancelSaveFeedback();announce('Draft saved.');
    // Open the card immediately. Its saved animation runs while the link is
    // being prepared, instead of delaying the network request by one second.
    if(isShareReady()&&!sheet.open&&document.visibilityState!=='hidden')showCreateLink(null,true).catch(()=>notice('Draft saved. Sharing could not be opened. Your saved draft is safe.'));
    else toast('Draft saved on this device');
  }

  function saveDraft(overwrite=false) {
    cancelSaveFeedback();
    if(reorderMode){reorderMode=false;render();focusElement('save');return;}
    if(adminEditor){window.dispatchEvent(new Event('liftally-admin-save'));return;}
    const name=plan.name.trim();
    $('planNameError').hidden=!!name;$('planName').setAttribute('aria-invalid',String(!name));
    if(!name){$('planNameError').textContent='Enter a plan name before saving.';$('planName').focus();return;}
    try {
      const currentRaw=localStorage.getItem(DRAFT_KEY);
      if(!overwrite&&currentRaw!==lastRaw){confirmAction('Replace the saved draft?','The saved draft changed in another tab. Saving will replace it with this plan.','Replace draft',()=>saveDraft(true));return;}
      const toSave=copy(plan);toSave.name=name;
      const now=new Date().toISOString();const raw=JSON.stringify({schemaVersion:1,plan:toSave,savedAt:now});
      localStorage.setItem(DRAFT_KEY,raw);
      plan=toSave;baseline=copy(plan);sharingSaved=true;savedAt=now;lastRaw=raw;notice('');render();startSaveFeedback();
    } catch (_) { notice('Could not save on this device. Your changes are still here. Try saving again.');announce('Draft could not be saved. Your changes are still here.'); }
  }
  function cancelEditing() {
    cancelSaveFeedback();
    if(adminEditor){window.dispatchEvent(new Event('liftally-admin-restore'));return;}
    const discard=()=>{
      try{const raw=localStorage.getItem(DRAFT_KEY);if(raw&&raw!==lastRaw){const saved=readSaved(raw);baseline=copy(saved.plan);sharingSaved=true;savedAt=saved.savedAt;lastRaw=raw;}}catch(_){/* Retain the last successfully loaded baseline. */}
      plan=copy(baseline);reorderMode=false;$('planNameError').hidden=true;$('planName').removeAttribute('aria-invalid');render();focusElement('planName');toast(savedAt?'Saved draft restored':'Unsaved changes discarded');
    };
    if(isDirty())confirmAction('Discard unsaved changes?','Your last saved draft will be kept. Changes made since then will be discarded.','Discard changes',discard);
    else {reorderMode=false;render();toast(savedAt?'You are viewing your saved draft':'Your plan is ready to edit');}
  }
  async function loadSuggestions() {
    suggestionState='loading';renderSuggestions();
    try{
      const response=await fetch('data/wot-planner-suggestions.json?v=20261210-groups1');if(!response.ok)throw Error('Unavailable');
      const data=await response.json();const seen=new Set();
      if(data.schemaVersion!==1||!Array.isArray(data.exercises)||data.exercises.length>60)throw Error('Invalid suggestions');
      suggestions=data.exercises.map(value=>{if(!value||typeof value.id!=='string'||!/^[a-z0-9-]{1,60}$/.test(value.id)||seen.has(value.id)||typeof value.name!=='string'||!value.name.trim()||value.name.length>120||!suggestionGroups.some(([key])=>key!=='all'&&key===value.group))throw Error('Invalid suggestion');seen.add(value.id);return{id:value.id,name:value.name.trim(),group:value.group};});
      suggestionState='ready';
    }catch(_){suggestionState='error';}
    renderSuggestions();if(daySearch&&sheet.open)renderDaySearch();
  }
  $('planName').addEventListener('input',()=>{cancelSaveFeedback();plan.name=$('planName').value;$('planNameError').hidden=true;$('planName').removeAttribute('aria-invalid');updateStatus();if(adminEditor)window.dispatchEvent(new Event('liftally-admin-editor-change'));});
  $('save').addEventListener('click',()=>saveDraft());$('cancel').addEventListener('click',cancelEditing);
  $('viewToggle').addEventListener('click',()=>{detailed=!detailed;try{localStorage.setItem(VIEW_KEY,detailed?'detailed':'compact');}catch(_){}render();focusElement('viewToggle');});
  $('suggestionGroups').innerHTML = suggestionGroups.map(([key,label]) => `<button type="button" class="suggestion-group" data-group="${key}" data-drag="suggestion-group" data-hold-chip data-id="${key}" draggable="false" aria-keyshortcuts="Shift+Enter" title="Tap to filter. Hold to drag all ${label} exercises to a day. Shift+Enter to choose a day." aria-pressed="${key === suggestionGroup}" aria-controls="suggestions">${label}</button>`).join('');
  function filterSuggestionGroup(key){if(!suggestionGroups.some(([id])=>id===key))return;suggestionGroup=key;renderSuggestions();$('suggestions').scrollTop=0;}

  $('suggestionGroups').addEventListener('click',event=>{
    const button=event.target.closest('[data-group]');if(!button)return;
    filterSuggestionGroup(button.dataset.group);
  });
  $('searchToggle').innerHTML=icons.search;
  $('searchToggle').addEventListener('click',()=>{$('suggestionsTitle').hidden=true;$('searchToggle').hidden=true;$('searchField').hidden=false;$('search').focus();});
  $('closeSearch').addEventListener('click',()=>{$('search').value='';$('searchField').hidden=true;$('suggestionsTitle').hidden=false;$('searchToggle').hidden=false;renderSuggestions();$('searchToggle').focus();});
  $('search').addEventListener('input',renderSuggestions);
  $('help').addEventListener('click',()=>openSheet('Plan your training',`<ul class="help-list"><li>Browse a muscle group or search suggestions, or add your own exercise. Pick a training day, or hold an exercise chip briefly, then drag it there.</li><li>Tap a planned exercise to edit sets and reps. Hold the whole chip briefly, then drag to reorder, move to another day, or return it to Suggested exercises to remove it. Start swiping before the hold to scroll normally. With a keyboard, press Enter to edit and Shift+Enter for movement options. Use day menus to rename, reorder or delete days.</li><li>Switch to detailed view to see targets. You can leave sets and reps blank.</li><li>Save draft keeps one plan in this browser on this device. Insert from Link keeps shared workouts as reusable groups. Hold a group or an exercise briefly, then drag into a day. Tap an exercise, or press Shift+Enter on a group, to choose a day. Highlighted chips are already in your plan. Importing does not require sign-in. Save draft opens a sharing card with a saved confirmation while preparing a public share link when you are signed in. Copy the link or choose a sharing app. The link is a snapshot; it does not keep devices in sync or start a workout.</li></ul><div class="sheet-actions"><button type="button" class="button" data-close>Got it</button></div>`));
  document.addEventListener('click',event=>{
    if(Date.now()<suppressClickUntil&&event.target.closest('[data-grab]')){event.preventDefault();return;}
    const button=event.target.closest('[data-action]');
    if(button&&!button.disabled){
      const key=button.dataset.id;
      switch(button.dataset.action){case'day-search':openDaySearch(key,button.id);break;case'choose-import':chooseImportedItem(key);break;case'toggle-import-source':toggleImportSource(key);break;case'toggle-import':toggleImportGroup(key);break;case'forget-import':forgetImportedSource(key);break;case'add-day':addDay();break;case'day-menu':dayMenu(key);break;case'edit-exercise':exerciseEditor(key);break;case'add-suggestion':addSuggestion(key);break;case'retry-suggestions':loadSuggestions();break;case'day-earlier':moveDay(key,plan.days.findIndex(x=>x.id===key)-1);break;case'day-later':moveDay(key,plan.days.findIndex(x=>x.id===key)+1);break;}
    }
    const grip=event.target.closest('[data-grab]');if(grip&&!grip.disabled){const source=grip.closest('[data-drag]');if(!source)return;if(grip.dataset.grab==='suggestion-group')filterSuggestionGroup(source.dataset.group);else if(grip.dataset.grab==='import-group'||grip.dataset.grab==='import-exercise')chooseImportedItem(source.dataset.id);else if(grip.dataset.grab==='suggestion')addSuggestion(source.dataset.suggestion);else if(grip.dataset.grab==='exercise')exerciseEditor(source.dataset.exercise);else announce('Drag this day, or use its earlier and later arrow buttons.');}
  });
  document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden')cancelSaveFeedback();});
  window.addEventListener('pagehide',cancelSaveFeedback);
  window.addEventListener('beforeunload',event=>{if(isDirty()){event.preventDefault();event.returnValue='';}});
  window.addEventListener('storage',event=>{if(event.key===DRAFT_KEY){cancelSaveFeedback();notice('The saved draft changed in another tab. Your current plan is still here. Save to replace it, or Cancel to load the saved draft.');}});
  function dragPayload(source) {
    if(!source)return null;
    if(source.dataset.drag==='day')return reorderMode?{type:'day',id:source.dataset.day}:null;
    if(reorderMode)return null;
    if(source.dataset.drag==='suggestion-group'){const group=suggestionGroups.find(([key])=>key===source.dataset.group);return group&&suggestions.some(x=>source.dataset.group==='all'||x.group===source.dataset.group)?{type:'suggestion-group',id:source.dataset.group,name:group[1]}:null;}
    if(source.dataset.drag==='exercise')return{type:'exercise',id:source.dataset.exercise};
    if(source.dataset.drag==='import-group'||source.dataset.drag==='import-exercise'){const item=sourceItem(source.dataset.id);return item?{type:source.dataset.drag,id:source.dataset.id,name:item.name}:null;}
    const suggestion=suggestions.find(x=>x.id===source.dataset.suggestion);return suggestion?{type:'suggestion',name:suggestion.name}:null;
  }
  function clearDropFeedback() { document.querySelectorAll('.drop-active,.insert-before,.insert-after').forEach(x=>x.classList.remove('drop-active','insert-before','insert-after'));document.querySelectorAll('.removal-active').forEach(x=>x.classList.remove('removal-active'));$('removalHint').hidden=true; }
  function dropTargetAt(x,y) {
    const element=document.elementFromPoint(x,y);if(!element||!activeDrag)return null;
    const card=element.closest('.day-card');
    if(activeDrag.type==='day'){
      if(!card||card.dataset.day===activeDrag.id)return null;
      const rect=card.getBoundingClientRect();return{kind:'day',card,dayID:card.dataset.day,after:x>rect.left+rect.width/2};
    }
    if(['suggestion-group','import-group','import-exercise'].includes(activeDrag.type)&&element.closest('.add-day'))return{kind:'new-day',card:element.closest('.add-day')};
    if(card){const chip=element.closest('[data-exercise]');if(chip&&chip.dataset.exercise===activeDrag.id)return null;const rect=chip?.getBoundingClientRect();return{kind:'exercise',card,dayID:card.dataset.day,chip,anchorID:chip?.dataset.exercise||null,after:rect?y>rect.top+rect.height/2:false};}
    if(activeDrag.type==='exercise'&&element.closest('#suggestionsSection,#importedGroups'))return{kind:'remove',zone:element.closest('#suggestionsSection,#importedGroups')};
    return null;
  }
  function showDropFeedback(target) {
    clearDropFeedback();if(!target)return;
    if(target.kind==='remove'){(target.zone||$('suggestionsSection')).classList.add('removal-active');$('removalHint').hidden=target.zone?.id==='importedGroups';return;}
    target.card.classList.add('drop-active');
    if(target.chip)target.chip.classList.add(target.after?'insert-after':'insert-before');
  }
  function commitDrop(target,payload) {
    if(!target||!payload)return;
    if(target.kind==='remove'){removeExercise(payload.id);return;}
    if(payload.type==='day'){
      const source=plan.days.findIndex(x=>x.id===payload.id),anchor=plan.days.findIndex(x=>x.id===target.dayID);
      moveDay(payload.id,anchor+(target.after?1:0)-(source<anchor?1:0));return;
    }
    if(payload.type==='exercise'){moveExercise(payload.id,target.dayID,target.anchorID,target.after);return;}
    if(payload.type==='suggestion-group'){addSuggestedGroup(payload.id,target);return;}
    if(payload.type==='import-group'||payload.type==='import-exercise'){addImportedItem(payload.id,target);return;}
    const exercise=makeExercise(payload.name),day=dayById(target.dayID);if(!day)return;
    if(mutate(next=>{const to=next.days.find(x=>x.id===target.dayID),anchor=target.anchorID?to.exercises.findIndex(x=>x.id===target.anchorID):-1;to.exercises.splice(anchor<0?to.exercises.length:anchor+(target.after?1:0),0,exercise);},`${payload.name} added to ${day.name}`)){preferredDay=target.dayID;focusElement(`exercise-${exercise.id}`);}
  }
  function endDrag() {
    cancelAnimationFrame(dragFrame);dragFrame=0;clearDropFeedback();
    document.querySelectorAll('.drag-source').forEach(x=>x.classList.remove('drag-source'));
    document.body.classList.remove('touch-dragging');dragGhost?.remove();dragGhost=null;activeDrag=null;
  }
  document.addEventListener('dragstart',event=>{
    const source=event.target.closest('[data-drag]'),payload=dragPayload(source);if(source?.hasAttribute('data-hold-chip')||!payload){event.preventDefault();return;}
    activeDrag=payload;event.dataTransfer.effectAllowed=['suggestion','suggestion-group','import-group','import-exercise'].includes(payload.type)?'copy':'move';event.dataTransfer.setData('text/plain','Liftally training plan item');source.classList.add('drag-source');
  });
  document.addEventListener('dragover',event=>{if(!activeDrag)return;const target=dropTargetAt(event.clientX,event.clientY);if(target){event.preventDefault();event.dataTransfer.dropEffect=['suggestion','suggestion-group','import-group','import-exercise'].includes(activeDrag.type)?'copy':'move';}showDropFeedback(target);autoScroll(event.clientX,event.clientY);});
  document.addEventListener('drop',event=>{if(!activeDrag)return;event.preventDefault();const payload=activeDrag,target=dropTargetAt(event.clientX,event.clientY);endDrag();commitDrop(target,payload);});
  document.addEventListener('dragend',endDrag);
  function autoScroll(x,y) {
    const rail=$('days'),rect=rail.getBoundingClientRect();
    if(y>=rect.top&&y<=rect.bottom){if(x<rect.left+28)rail.scrollLeft-=12;else if(x>rect.right-28)rail.scrollLeft+=12;const card=document.elementFromPoint(x,y)?.closest('.day-card');const list=card?.querySelector('.exercise-list');if(list){const r=list.getBoundingClientRect();if(y<r.top+26)list.scrollTop-=9;else if(y>r.bottom-26)list.scrollTop+=9;}}
    if(y<85)window.scrollBy(0,-8);else if(y>innerHeight-60)window.scrollBy(0,8);
  }
  function touchFrame() {
    if(!touchDrag?.active)return;
    const {x,y}=touchDrag;autoScroll(x,y);showDropFeedback(dropTargetAt(x,y));dragFrame=requestAnimationFrame(touchFrame);
  }
  function beginPointerDrag() {
    if(!touchDrag||touchDrag.active)return;
    const {source,payload}=touchDrag;
    touchDrag.active=true;activeDrag=payload;source.classList.add('drag-source');document.body.classList.add('touch-dragging');
    dragGhost=document.createElement('div');dragGhost.className='drag-ghost';dragGhost.textContent=['suggestion','suggestion-group','import-group','import-exercise'].includes(payload.type)?payload.name:payload.type==='day'?dayById(payload.id)?.name:exerciseById(payload.id)?.exercise.exerciseName;document.body.append(dragGhost);dragGhost.style.left=`${touchDrag.x+8}px`;dragGhost.style.top=`${touchDrag.y-35}px`;touchFrame();
  }
  document.addEventListener('pointerdown',event=>{
    if(event.button!==0)return;const grip=event.target.closest('[data-grab]');if(!grip||grip.disabled)return;
    const source=grip.closest('[data-drag]'),payload=dragPayload(source);if(!payload)return;
    // The explicit grip owns pointer dragging; the rest of a card remains scrollable.
    // Prevent a competing native drag from swallowing the final pointerup event.
    event.preventDefault();
    touchDrag={pointerId:event.pointerId,pointerType:event.pointerType,source,grip,payload,x:event.clientX,y:event.clientY,startX:event.clientX,startY:event.clientY,active:false,timer:0};
    grip.setPointerCapture(event.pointerId);
    if(event.pointerType!=='mouse')touchDrag.timer=setTimeout(beginPointerDrag,180);
  });
  document.addEventListener('pointermove',event=>{
    if(!touchDrag||event.pointerId!==touchDrag.pointerId)return;touchDrag.x=event.clientX;touchDrag.y=event.clientY;
    const distance=Math.hypot(event.clientX-touchDrag.startX,event.clientY-touchDrag.startY);
    // A dedicated grip is already touch-action:none. A deliberate drag should
    // start without requiring a stationary long press; card bodies still pan.
    const threshold=touchDrag.pointerType==='mouse'?4:8;
    if(!touchDrag.active&&distance>threshold){clearTimeout(touchDrag.timer);beginPointerDrag();}
    if(touchDrag.active){event.preventDefault();dragGhost.style.left=`${Math.min(event.clientX+8,innerWidth-120)}px`;dragGhost.style.top=`${event.clientY-35}px`;}
  },{passive:false});
  function finishTouch(event,cancelled=false) {
    if(!touchDrag||event.pointerId!==touchDrag.pointerId)return;
    const current=touchDrag;clearTimeout(current.timer);touchDrag=null;
    if(current.active){event.preventDefault();suppressClickUntil=Date.now()+400;const target=cancelled?null:dropTargetAt(event.clientX,event.clientY);endDrag();if(!cancelled)commitDrop(target,current.payload);}
    else if(!cancelled){
      suppressClickUntil=Date.now()+400;
      if(current.payload.type==='suggestion-group')filterSuggestionGroup(current.payload.id);
      else if(current.payload.type==='import-group'||current.payload.type==='import-exercise')chooseImportedItem(current.payload.id);
      else if(current.payload.type==='suggestion')addSuggestion(current.source.dataset.suggestion);
      else if(current.payload.type==='exercise')exerciseEditor(current.payload.id);
      else announce('Drag this day, or use its earlier and later arrow buttons.');
    }
  }
  document.addEventListener('pointerup',event=>finishTouch(event));document.addEventListener('pointercancel',event=>finishTouch(event,true));
  document.addEventListener('contextmenu',event=>{if(event.target.closest('[data-grab]'))event.preventDefault();});
  window.addEventListener('blur',()=>{if(touchDrag){clearTimeout(touchDrag.timer);touchDrag=null;}endDrag();});

  function exerciseMoveOptions(exerciseID) {
    const found=exerciseById(exerciseID);if(!found)return;
    const {day,exercise}=found,index=day.exercises.findIndex(x=>x.id===exerciseID);
    openSheet(`Move ${exercise.exerciseName}`,`<div class="button-list"><button id="exerciseEarlier" class="button" type="button" ${index===0?'disabled':''}>Move earlier</button><button id="exerciseLater" class="button" type="button" ${index===day.exercises.length-1?'disabled':''}>Move later</button><button id="exerciseOtherDay" class="button" type="button">Move to day</button><button id="exerciseRemove" class="button danger" type="button">Remove exercise</button></div><div class="sheet-actions"><button type="button" class="button" data-close>Close</button></div>`,{returnFocus:`exercise-${exerciseID}`});
    $('exerciseEarlier').onclick=()=>moveExercise(exerciseID,day.id,day.exercises[index-1]?.id,false);
    $('exerciseLater').onclick=()=>moveExercise(exerciseID,day.id,day.exercises[index+1]?.id,true);
    $('exerciseOtherDay').onclick=()=>chooseDay(`Move ${exercise.exerciseName} to`,dayID=>moveExercise(exerciseID,dayID),`exercise-${exerciseID}`);
    $('exerciseRemove').onclick=()=>removeExercise(exerciseID);
  }
  document.addEventListener('keydown',event=>{
    if(event.key!=='Enter'||!event.shiftKey||reorderMode)return;
    const source=event.target.closest('[data-hold-chip]'),payload=dragPayload(source);if(!payload)return;
    event.preventDefault();
    if(payload.type==='exercise')exerciseMoveOptions(payload.id);
    else if(payload.type==='suggestion-group')chooseDay(`Add ${payload.name} exercises to`,dayID=>addSuggestedGroup(payload.id,{kind:'exercise',dayID}),source);
    else if(payload.type==='import-group'||payload.type==='import-exercise')chooseImportedItem(payload.id);
    else if(payload.type==='suggestion')addSuggestion(source.dataset.suggestion);
  });
  window.LiftallyChipGestures.attach({
    findSource(target){
      if(sheet.open||reorderMode||target.closest('button:disabled'))return null;
      const source=target.closest('[data-hold-chip]');return dragPayload(source)?source:null;
    },
    onStart(source,point){
      const payload=dragPayload(source);if(!payload)return;
      touchDrag={source,payload,x:point.x,y:point.y,active:false};beginPointerDrag();
      announce(`${payload.name||exerciseById(payload.id)?.exercise.exerciseName||'Item'} picked up. Drag to a day, or press Escape to cancel.`);
    },
    onMove(point){
      if(!touchDrag?.active)return;touchDrag.x=point.x;touchDrag.y=point.y;
      dragGhost.style.left=`${Math.min(point.x+8,innerWidth-120)}px`;dragGhost.style.top=`${point.y-35}px`;
    },
    onEnd(point,cancelled){
      if(!touchDrag?.active)return;
      const payload=touchDrag.payload,target=cancelled?null:dropTargetAt(point.x,point.y);touchDrag=null;endDrag();
      if(!cancelled)commitDrop(target,payload);else announce('Move cancelled.');
    }
  });

  function addSuggestedGroup(key,target) {
    const group=suggestionGroups.find(([id])=>id===key),entries=suggestions.filter(x=>key==='all'||x.group===key);if(!group||!entries.length)return false;
    const additions=entries.map(x=>makeExercise(x.name));
    const day=target.kind==='new-day'?{...makeDay(plan.days.length+1),name:group[1]}:dayById(target.dayID);if(!day)return false;
    const success=mutate(next=>{
      if(target.kind==='new-day')next.days.push(day);
      const destination=next.days.find(x=>x.id===day.id),anchor=target.anchorID?destination.exercises.findIndex(x=>x.id===target.anchorID):-1;
      destination.exercises.splice(anchor<0?destination.exercises.length:anchor+(target.after?1:0),0,...additions);
    },`${group[1]} exercises added to ${day.name}`);
    if(success){preferredDay=day.id;revealDay(day.id);closeSheet(`exercise-${additions[0].id}`);}return success;
  }
  function sourceItem(key) {
    const parts=String(key).split(':');if(parts.length<2||parts.length>3||!parts.slice(1).every(x=>/^\d+$/.test(x)))return null;
    const source=importedSources.find(x=>x.shareID===parts[0]),day=source?.snapshot.days[Number(parts[1])];if(!day)return null;
    const groupKey=`${source.shareID}:${Number(parts[1])}`;
    if(parts.length===2)return {name:day.name,groupKey,source,day,exercises:day.exercises.map((exercise,index)=>({exercise,index}))};
    const index=Number(parts[2]),exercise=day.exercises[index];return exercise?{name:exercise.exerciseName,groupKey,source,day,exercises:[{exercise,index}]}:null;
  }
  function validImportedSource(value) {
    if(!value||!/^[A-Za-z0-9_-]{32}$/.test(value.shareID)||!Array.isArray(value.snapshot?.days))return false;
    try{return validatePlan({planID:value.shareID,name:value.snapshot.name,days:value.snapshot.days.map((day,index)=>({id:`day-${index}`,name:day.name,exercises:day.exercises.map((ex,i)=>({...ex,id:`exercise-${index}-${i}`}))}))});}catch{return false;}
  }
  function persistImportedSources() {
    if(adminEditor)return;
    try{localStorage.setItem(IMPORT_KEY,JSON.stringify({schemaVersion:1,sources:importedSources}));}
    catch{notice('Imported groups are available on this page, but could not be saved on this device.');}
  }
  function loadImportedSources() {
    try{const saved=JSON.parse(localStorage.getItem(IMPORT_KEY)||'null');if(!saved)return;if(saved.schemaVersion!==1||!Array.isArray(saved.sources)||saved.sources.length>10||!saved.sources.every(validImportedSource)||new Set(saved.sources.map(x=>x.shareID)).size!==saved.sources.length)throw Error('Invalid imported groups');importedSources=copy(saved.sources);}
    catch{notice('Saved imported groups could not be opened. Your training plan is unchanged. Paste a shared plan link to load its groups again.');}
  }
  function rememberImportedSource(shareID,snapshot) {
    const value={shareID,snapshot:copy(snapshot)};if(!validImportedSource(value))throw Error('This shared plan cannot be kept as reusable groups.');
    if(!importedSources.some(x=>x.shareID===shareID)&&importedSources.length>=10){importError('Remove an imported source before adding another (maximum 10 sources).');return false;}
    importedSources=[value,...importedSources.filter(x=>x.shareID!==shareID)];
    expandedImportSources.add(shareID);persistImportedSources();renderImportedGroups();return true;
  }
  function tagImportedPlan(incoming,shareID) {
    if(!shareID)return;
    incoming.days.forEach((day,index)=>day.exercises.forEach((exercise,i)=>{exercise.sourceGroupKey=`${shareID}:${index}`;exercise.sourceExerciseKey=`${shareID}:${index}:${i}`;}));
  }
  function importedItemPlanned(groupKey,index,exercise) {
    return plan.days.some(day=>day.exercises.some(placed=>placed.sourceGroupKey===groupKey&&placed.sourceExerciseKey===`${groupKey}:${index}`&&normalName(placed.exerciseName)===normalName(exercise.exerciseName)));
  }
  function renderImportedGroups() {
    const target=$('importedGroups');if(!target)return;
    const focus=target.contains(document.activeElement)?document.activeElement.id:null;
    target.hidden=importedSources.length===0;
    target.innerHTML=importedSources.map(source=>{
      const open=expandedImportSources.has(source.shareID),bodyID=`import-source-body-${source.shareID}`;
      const groups=source.snapshot.days.map((day,index)=>{
        const key=`${source.shareID}:${index}`,expanded=expandedImportGroups.has(key),planned=day.exercises.some((ex,i)=>importedItemPlanned(key,i,ex));
        return `<div class="import-group-chip ${planned?'planned':''} ${expanded?'is-open':''}" data-drag="import-group" data-hold-chip data-id="${key}" draggable="false"><button type="button" id="import-group-${key}" class="import-group-toggle" aria-keyshortcuts="Shift+Enter" aria-describedby="chipGestureHelp" title="Tap to show exercises; hold to drag the group; Shift+Enter to choose a day" data-action="toggle-import" data-id="${key}" aria-expanded="${expanded}" aria-controls="import-items-${key}" ${reorderMode?'disabled':''}><span>${escape(day.name)}</span><span class="sr-only">${planned?', in this plan':''}</span></button></div>`;
      }).join('');
      const panels=source.snapshot.days.map((day,index)=>{
        const key=`${source.shareID}:${index}`,expanded=expandedImportGroups.has(key);
        return `<div id="import-items-${key}" class="imported-exercise-chips" role="group" aria-labelledby="import-group-${key}" ${expanded?'':'hidden'}>${day.exercises.map((ex,i)=>{
          const itemKey=`${key}:${i}`,used=importedItemPlanned(key,i,ex),detail=targets(ex);
          return `<div class="suggestion-chip import-source-exercise ${used?'planned':''}" data-drag="import-exercise" data-hold-chip data-id="${itemKey}" draggable="false"><button id="import-exercise-${itemKey}" type="button" class="suggestion-add" aria-keyshortcuts="Shift+Enter" aria-describedby="chipGestureHelp" data-action="choose-import" data-id="${itemKey}" aria-label="Add ${escape(ex.exerciseName)} to a day${used?', already in this plan':''}" ${reorderMode?'disabled':''}><span>${escape(ex.exerciseName)}</span>${detailed&&detail?`<span class="target-summary">${escape(detail)}</span>`:''}</button></div>`;
        }).join('')}</div>`;
      }).join('');
      return `<section class="imported-source"><div class="imported-source-heading"><h3><button type="button" id="import-source-${source.shareID}" class="import-source-toggle" data-action="toggle-import-source" data-id="${source.shareID}" aria-expanded="${open}" aria-controls="${bodyID}"><svg class="source-chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg><span>${escape(source.snapshot.name)}</span></button></h3><button class="icon-button remove-import-source" type="button" data-action="forget-import" data-id="${source.shareID}" aria-label="Remove imported source ${escape(source.snapshot.name)}" title="Remove source; keep exercises in your plan" ${reorderMode?'disabled':''}>×</button></div><div id="${bodyID}" class="import-source-body" ${open?'':'hidden'}><div class="import-day-groups" role="group" aria-label="Training days in ${escape(source.snapshot.name)}">${groups}</div>${panels}</div></section>`;
    }).join('');
    if(focus)focusElement(focus);
  }
  function toggleImportSource(shareID) {
    if(!importedSources.some(x=>x.shareID===shareID))return;
    if(expandedImportSources.has(shareID))expandedImportSources.delete(shareID);else expandedImportSources.add(shareID);
    renderImportedGroups();
  }
  function toggleImportGroup(key) {
    const item=sourceItem(key);if(!item||String(key).split(':').length!==2)return;
    const wasOpen=expandedImportGroups.has(key),prefix=item.source.shareID+':';
    for(const other of expandedImportGroups)if(other.startsWith(prefix))expandedImportGroups.delete(other);
    if(!wasOpen)expandedImportGroups.add(key);
    expandedImportSources.add(item.source.shareID);renderImportedGroups();
  }
  function forgetImportedSource(shareID) {
    importedSources=importedSources.filter(x=>x.shareID!==shareID);expandedImportSources.delete(shareID);for(const key of expandedImportGroups)if(key.startsWith(shareID+':'))expandedImportGroups.delete(key);
    if(importedShareID===shareID)resetImport();persistImportedSources();renderImportedGroups();toast('Imported source removed. Your training plan is unchanged.');focusElement('workoutLink');
  }
  function chooseImportedItem(key) {
    const item=sourceItem(key);if(!item)return;
    chooseDay(`Add ${item.name} to`,dayID=>addImportedItem(key,{kind:'exercise',dayID}),key.split(':').length===2?`import-group-${key}`:`import-exercise-${key}`);
  }
  function addImportedItem(key,target) {
    const item=sourceItem(key);if(!item||!item.exercises.length)return false;
    const additions=item.exercises.map(({exercise,index})=>({...copy(exercise),id:id(),sourceGroupKey:item.groupKey,sourceExerciseKey:`${item.groupKey}:${index}`}));
    const day=target.kind==='new-day'?{...makeDay(plan.days.length+1),name:key.split(':').length===2?item.day.name:`Day ${plan.days.length+1}`}:dayById(target.dayID);if(!day)return false;
    const success=mutate(next=>{
      if(target.kind==='new-day')next.days.push(day);
      const destination=next.days.find(x=>x.id===day.id),anchor=target.anchorID?destination.exercises.findIndex(x=>x.id===target.anchorID):-1;
      destination.exercises.splice(anchor<0?destination.exercises.length:anchor+(target.after?1:0),0,...additions);
    },`${item.name} added to ${day.name}`);
    if(success){preferredDay=day.id;revealDay(day.id);closeSheet(`exercise-${additions[0].id}`);}return success;
  }

  function setPreviewLoading(loading){
    const button=$('previewLink');button.disabled=loading;button.classList.toggle('is-loading',loading);button.setAttribute('aria-busy',String(loading));button.setAttribute('aria-label',loading?'Loading shared plan':'Import shared plan');button.title=loading?'Loading shared plan':'Import shared plan';
  }
  function importError(message) { $('importLinkError').textContent=message;$('importLinkError').hidden=!message; }
  function resetImport() {
    importRequest++;importController?.abort();importController=null;importedSnapshot=null;importedShareID=null;
    $('importPreview').hidden=true;$('importPreview').replaceChildren();
    setPreviewLoading(false);importError('');
  }
  function previewMarkup(snapshot) {
    return snapshot.hasExplanation ? '<p class="field-help">Imports training days and targets only. AI explanations are not imported.</p>' : '';
  }
  async function previewImport() {
    resetImport();const request=importRequest,controller=new AbortController();importController=controller;
    const input=$('workoutLink').value;
    setPreviewLoading(true);
    const timeout=setTimeout(()=>controller.abort(),20000);
    try {
      const tools=await linkTools();const shareID=tools.parseShareLink(input);
      const snapshot=await tools.readSharedPlan(shareID,{signal:controller.signal});
      if(request!==importRequest)return;
      if(!rememberImportedSource(shareID,snapshot))return;
      importedSnapshot=snapshot;importedShareID=shareID;
      $('importPreview').innerHTML=previewMarkup(snapshot)+`<div class="sheet-actions"><button type="button" class="button" id="appendImportedDays">Add days to plan</button><button type="button" class="button primary" id="replaceImportedPlan">Use as new draft</button></div><p id="importApplyError" class="field-error" role="alert" hidden></p>`;
      $('importPreview').hidden=false;
      $('appendImportedDays').onclick=()=>applyImport(false);
      $('replaceImportedPlan').onclick=()=>applyImport(true);
      announce('Shared plan loaded. Review it before importing.');
    } catch(error) { if(request===importRequest)importError(error.name==='AbortError'?'Loading timed out. Try again.':error.message || 'Could not load this plan. Try again.'); }
    finally {clearTimeout(timeout);if(request===importRequest){setPreviewLoading(false);importController=null;}}
  }
  async function applyImport(replace) {
    const snapshot=importedSnapshot;if(!snapshot)return;
    const tools=await linkTools();if(snapshot!==importedSnapshot)return;
    const incoming=tools.toLocalPlan(snapshot);tagImportedPlan(incoming,importedShareID);const count=plan.days.reduce((sum,day)=>sum+day.exercises.length,0);
    const apply=()=>{
      if(mutate(next=>{
        if(replace){next.planID=incoming.planID;next.name=incoming.name;next.days=incoming.days;}
        else {next.days.push(...incoming.days);next.days.forEach((day,index)=>day.dayNumber=index+1);}
      },'Shared plan added. Save draft to keep it on this device.')){
        preferredDay=incoming.days[0].id;resetImport();revealDay(preferredDay);focusElement('save');
      }
    };
    if(!replace && (plan.days.length+incoming.days.length>7 || count+snapshot.exerciseCount>100)){
      $('importApplyError').textContent='This would exceed 7 days or 100 exercises. Use as new draft instead.';$('importApplyError').hidden=false;return;
    }
    if(replace && (isDirty() || count>0))confirmAction('Use as a new draft?','This replaces the plan on screen. Your saved draft stays unchanged until you save again.','Use new draft',apply);
    else apply();
  }
  async function showCreateLink(verifiedURL=null,animateSaved=false) {
    if(!isShareReady()){notice('Save your draft before sharing.');focusElement('save');return;}
    const suppliedURL=typeof verifiedURL==='string'?verifiedURL:null;
    if(adminEditor&&!suppliedURL){window.dispatchEvent(new Event('liftally-admin-publish'));return;}
    if(suppliedURL&&!/^https:\/\/liftally\.app\/wot\/weekly-plan\/[A-Za-z0-9_-]{32}$/.test(suppliedURL))return;
    const captured=copy(plan),signature=JSON.stringify(captured);let payload;
    if(!isShareReady()||JSON.stringify(plan)!==signature||sheet.open)return;
    const svg=body=>`<svg viewBox="0 0 24 24" aria-hidden="true">${body}</svg>`;
    const art={
      link:'<span class="share-link-emoji">🔗</span>',
      copy:svg('<rect x="8" y="8" width="12" height="13" rx="3"/><path d="M15 8V6a3 3 0 0 0-3-3H6a3 3 0 0 0-3 3v7a3 3 0 0 0 3 3h2"/>'),
      facebook:svg('<path d="M14 22v-9h3l.5-4H14V7c0-1 .3-2 2-2h2V1.4A23 23 0 0 0 15 1c-3 0-5 2-5 5v3H7v4h3v9Z"/>'),
      x:svg('<path d="M18.9 2H22l-6.8 7.8L23.2 22h-6.4l-5-7.6L5.1 22H2l8.3-9.5L2.5 2H9l4.6 6.9ZM17.9 20h1.7L8 4H6.3Z"/>'),
      whatsapp:svg('<path d="M20.5 3.5a11.3 11.3 0 0 0-18 13.4L1 23l6.3-1.6A11.3 11.3 0 0 0 20.5 3.5ZM12 21a9 9 0 0 1-4.6-1.3l-.3-.2-3.7 1 1-3.6-.2-.4A9 9 0 1 1 12 21Zm5-6.7c-.3-.1-1.7-.8-2-.9-.3-.1-.5-.1-.7.2l-.9 1c-.2.2-.4.2-.7.1a7.4 7.4 0 0 1-3.6-3.2c-.3-.5.3-.5.8-1.4.1-.2.1-.4 0-.6L9 7.6c-.2-.5-.5-.4-.7-.4H8c-.3 0-.5.1-.7.3-.8.8-1.1 1.8-.6 3a11 11 0 0 0 6.3 6c2.3.9 3.3.3 3.8-.7.2-.4.3-1 .2-1.2Z"/>'),
      telegram:svg('<path d="m22 3-3.4 17c-.2 1-1 1.2-1.7.7l-5.2-3.8-2.5 2.4c-.3.3-.5.5-1 .5l.4-5.3L18.3 6c.4-.4-.1-.6-.6-.3L5.7 13.3.6 11.7c-1.1-.3-1.1-1.1.2-1.6L21 2.3c.9-.3 1.6.2 1 1Z"/>'),
      linkedin:svg('<path d="M5 7a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM3 9h4v12H3Zm6 0h4v1.7A4 4 0 0 1 16.5 9c3.2 0 4.5 1.9 4.5 5.3V21h-4v-6.1c0-1.8-.5-2.9-2-2.9-1.4 0-2 1-2 2.9V21H9Z"/>'),
    };
    const networks=[['facebook','Facebook'],['x','X'],['whatsapp','WhatsApp'],['telegram','Telegram'],['linkedin','LinkedIn']];
    const networkMarkup=networks.map(([key,label])=>`<a id="share-${key}" class="share-channel" target="_blank" rel="noopener noreferrer" aria-label="Share plan on ${label}"><span class="share-channel-icon ${key}">${art[key]}</span><span>${label}</span></a>`).join('');
    const savedMarkup=animateSaved?'<div id="shareSavedFeedback" class="share-saved-feedback is-animating"><svg class="save-check" viewBox="0 0 24 24" aria-hidden="true"><path pathLength="1" d="m5 12 4 4L19 6"/></svg><span class="saved-label">Saved</span></div>':'';
    openSheet('Share this Plan',`<button id="closeShareLink" class="icon-button share-dialog-close" type="button" data-close aria-label="Close share dialog" title="Close">×</button>${savedMarkup}<p class="share-card-subtitle">Open this link in Liftally to preview and import the plan, or use it on the web.</p><p id="shareStatus" class="share-card-status" role="status">Preparing your share link…</p><div id="shareSignIn" class="sheet-actions" hidden><a class="button sign-in-link" href="/?sign-in=1&amp;returnTo=wot-planner">Sign in to create link</a></div><p id="shareError" class="field-error" role="alert" hidden></p><div id="shareResult" hidden><label for="createdPlanLink">Share your link</label><div class="share-card-url"><input id="createdPlanLink" type="text" readonly spellcheck="false" autocomplete="off"><button id="copyPlanLink" class="icon-button" type="button" aria-label="Copy plan link" title="Copy link">${art.copy}</button></div><details class="share-app-help"><summary>Using this link in the app</summary><p>On an iPhone with Liftally installed, open the link to preview the plan and save a copy. If it stays in your browser, paste the link into Insert from Link in Liftally.</p><p>New to Liftally? Download the app, then open this same link again. Later edits do not automatically update an imported copy.</p></details><p class="share-card-label">Share to</p><div class="share-channels">${networkMarkup}</div></div><div class="sheet-actions"><button id="retryShareLink" class="button primary" type="submit" hidden>Try again</button></div>`,{returnFocus:'save',className:'share-card',decoration:`<div class="share-card-badge" aria-hidden="true">${art.link}</div>`,submit:prepare});
    const status=$('shareStatus');let readyURL=null;
    if(animateSaved){
      const element=$('shareSavedFeedback'),record={element,timer:0,onEnd:null};saveFeedback=record;
      record.onEnd=event=>{if(event.target===element&&event.animationName==='saved-card-feedback'&&saveFeedback===record)cancelSaveFeedback();};
      element.addEventListener('animationend',record.onEnd);
      const reduced=window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches===true;
      record.timer=setTimeout(()=>{if(saveFeedback===record)cancelSaveFeedback();},reduced?200:1200);
    }
    $('copyPlanLink').onclick=async()=>{
      if(!readyURL)return;
      try{await window.LiftallyPlanSharing.copy(readyURL);if(status.isConnected){status.textContent='Link copied.';$('copyPlanLink').setAttribute('aria-label','Link copied');}}
      catch{if(status.isConnected){$('createdPlanLink').focus();$('createdPlanLink').select();status.textContent='Select and copy the link.';}}
    };
    function renderResult(url){
      readyURL=url;createdShare={signature,url};$('shareResult').hidden=false;$('createdPlanLink').value=url;$('shareSignIn').hidden=true;$('retryShareLink').hidden=true;status.textContent='';
      const text=captured.name+' · Liftally';
      const destinations={facebook:['https://www.facebook.com/sharer/sharer.php',{u:url}],x:['https://x.com/intent/tweet',{url,text}],whatsapp:['https://wa.me/',{text:text+'\n'+url}],telegram:['https://t.me/share/url',{url,text}],linkedin:['https://www.linkedin.com/sharing/share-offsite/',{url}]};
      for(const [key,[base,params]] of Object.entries(destinations)){const target=new URL(base);for(const [name,value]of Object.entries(params))target.searchParams.set(name,value);$(`share-${key}`).href=target.href;}
    }
    async function generate(){
      if(readyURL||linkCreating||!status.isConnected||!isShareReady()||JSON.stringify(plan)!==signature)return;
      linkCreating=true;$('shareError').hidden=true;$('retryShareLink').hidden=true;$('closeShareLink').disabled=true;status.textContent='Creating your share link…';
      const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),30000);
      try{const url=await(await linkTools()).createSharedPlan(payload,{signal:controller.signal});if(status.isConnected)renderResult(url);}
      catch(error){if(status.isConnected){$('shareError').textContent=error.name==='AbortError'?'Creating the link timed out. Your draft is saved.':error.message||'Could not create a link. Your draft is saved.';$('shareError').hidden=false;status.textContent='';if(error.code==='sign-in-required')$('shareSignIn').hidden=false;else $('retryShareLink').hidden=false;}}
      finally{clearTimeout(timeout);linkCreating=false;if(status.isConnected)$('closeShareLink').disabled=false;}
    }
    async function prepare(){
      if(suppliedURL){renderResult(suppliedURL);return;}
      if(createdShare?.signature===signature){renderResult(createdShare.url);return;}
      try{
        const tools=await linkTools();if(!status.isConnected||JSON.stringify(plan)!==signature)return;
        payload=tools.createPayload(captured);
        const user=await tools.signedInUser();if(!status.isConnected)return;
        if(!user){$('shareSignIn').hidden=false;status.textContent='Your draft is saved. Sign in to create its share link.';return;}
        return generate();
      }catch(error){if(status.isConnected){$('shareError').textContent=error.message||'Could not prepare the share link. Your draft is saved.';$('shareError').hidden=false;status.textContent='Your draft is saved.';$('retryShareLink').hidden=false;}}
    }
    await prepare();
  }
  $('insertLinkForm').addEventListener('submit',event=>{event.preventDefault();previewImport();});
  $('workoutLink').addEventListener('input',resetImport);
  $('createLink')?.addEventListener('click',showCreateLink);

  if(adminEditor){
    window.liftallyAdminEditor=Object.freeze({
      getPlan:()=>copy(plan),
      isDirty,
      reset(){cancelSaveFeedback();plan=makePlan();baseline=copy(plan);savedAt=null;sharingSaved=false;reorderMode=false;render();},
      setPlan(incoming){
        cancelSaveFeedback();
        if(!validatePlan(incoming))throw Error('This draft is not supported by the planner.');
        plan=copy(incoming);baseline=copy(plan);sharingSaved=false;savedAt=new Date().toISOString();preferredDay=plan.days[0].id;reorderMode=false;render();
      },
      isShareReady,
      cancelSaveFeedback,
      offerSharing(){if(isShareReady())startSaveFeedback();},
      showShareCard(url){return showCreateLink(url,true);},
      markSaved(){baseline=copy(plan);sharingSaved=true;savedAt=new Date().toISOString();updateStatus();}
    });
  }else {loadDraft();loadImportedSources();}
  render();loadSuggestions();
  // Keep keyboard navigation below the actual pinned board height, including
  // responsive card heights, detailed view and day-reorder controls.
  const board=$('plannerBoard');
  if(board){
    let measuredHeight=0;
    const measureBoard=()=>{const height=Math.ceil(board.getBoundingClientRect().height);if(height!==measuredHeight){measuredHeight=height;$('planner').style.setProperty('--planner-board-height',`${height}px`);}};
    if(typeof ResizeObserver==='function')new ResizeObserver(measureBoard).observe(board);
    window.addEventListener('resize',measureBoard);measureBoard();
  }
  const pageParams=new URLSearchParams(location.search);
  if(pageParams.get('resume')==='create-link'){const url=new URL(location.href);url.searchParams.delete('resume');history.replaceState(null,'',url.pathname+url.search+url.hash);showCreateLink();}
  const sharedImport=pageParams.get('import');
  if(sharedImport){if(/^[A-Za-z0-9_-]{32}$/.test(sharedImport)){$('workoutLink').value=`https://liftally.app/wot/weekly-plan/${sharedImport}`;previewImport();}else importError('This shared plan link is invalid.');}

})();
