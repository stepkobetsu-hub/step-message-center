const W = ['日','月','火','水','木','金','土'];
let students=[], templates=[], selected=new Map(), currentTemplate=null, files=[], activeGrades=new Set(['全生徒']), sortMode='asc', historyMode='normal', historyLoadSeq=0;
let absenceReadPromise=null, absenceRefreshPromise=null;
let studentListVisible=false;
let freePreviewVisible=false;
let freeCompleteFolded=false;
const SEND_LOG_STORAGE_KEY='step_send_requests_v1';
const $=id=>document.getElementById(id);
function fmtDate(d){const x=new Date(d+'T00:00:00');return `${d.replaceAll('-','/')}（${W[x.getDay()]}）`}
function jpDateOnly(d){const x=new Date(d+'T00:00:00');return `${x.getMonth()+1}月${x.getDate()}日`}
function jpShort(d){const x=new Date(d+'T00:00:00');return `${x.getMonth()+1}月${x.getDate()}日（${W[x.getDay()]}）`}
function today(){return new Date().toISOString().slice(0,10)}
function timeText(){return $('timeSelect').value==='custom'?$('customTime').value:$('timeSelect').value}
function getDefaultTimeSlotByJapanTime(now=new Date()){
  const jp=new Date(now.toLocaleString('en-US',{timeZone:'Asia/Tokyo'}));
  const minutes=jp.getHours()*60+jp.getMinutes();
  if(minutes>=12*60+50 && minutes<14*60+20)return '13：00-14：15';
  if(minutes>=14*60+20 && minutes<15*60+45)return '14：20-15：35';
  if(minutes>=15*60+45 && minutes<17*60+10)return '15：45-17：00';
  if(minutes>=17*60+10 && minutes<18*60+35)return '17：10-18：25';
  if(minutes>=18*60+35 && minutes<20*60)return '18：35-19：50';
  if(minutes>=20*60 && minutes<21*60+16)return '20：00-21：15';
  return '17：10-18：25';
}
function setInitialTimeSlot(){
  const select=$('timeSelect');
  if(!select)return;
  select.value=getDefaultTimeSlotByJapanTime();
}
function gradeMatchOne(g,f){if(f==='全生徒'||f==='全学年')return true;if(f==='全小学生')return g.startsWith('小');if(f==='全中学生')return g.startsWith('中');if(f==='全高校生')return g.startsWith('高');return g===f}
function gradeMatch(g){if(!activeGrades.size)return false;if(activeGrades.has('全生徒'))return true;return [...activeGrades].some(f=>gradeMatchOne(g,f))}
const GRADE_ORDER=['小1','小2','小3','小4','小5','小6','中1','中2','中3','高1','高2','高3'];
function gradeRank(g){const i=GRADE_ORDER.indexOf(g);return i>=0?i:999}
function gradeClass(g){if(String(g).startsWith('小'))return 'gradeElem';if(String(g).startsWith('中'))return 'gradeJr';if(String(g).startsWith('高'))return 'gradeHigh';return ''}
function normalizeStudentSearch_(value){return String(value||'').normalize('NFKC').replace(/髙/g,'高').toLowerCase().replace(/[ァ-ヶ]/g,ch=>String.fromCharCode(ch.charCodeAt(0)-0x60)).replace(/[\s　]+/g,'')}
const ROMAJI_PAIRS_={
  'きゃ':'kya','きゅ':'kyu','きょ':'kyo','ぎゃ':'gya','ぎゅ':'gyu','ぎょ':'gyo',
  'しゃ':'sha','しゅ':'shu','しょ':'sho','じゃ':'ja','じゅ':'ju','じょ':'jo',
  'ちゃ':'cha','ちゅ':'chu','ちょ':'cho','ぢゃ':'ja','ぢゅ':'ju','ぢょ':'jo',
  'にゃ':'nya','にゅ':'nyu','にょ':'nyo','ひゃ':'hya','ひゅ':'hyu','ひょ':'hyo',
  'びゃ':'bya','びゅ':'byu','びょ':'byo','ぴゃ':'pya','ぴゅ':'pyu','ぴょ':'pyo',
  'みゃ':'mya','みゅ':'myu','みょ':'myo','りゃ':'rya','りゅ':'ryu','りょ':'ryo',
  'うぃ':'wi','うぇ':'we','うぉ':'wo','ゔぁ':'va','ゔぃ':'vi','ゔぇ':'ve','ゔぉ':'vo',
  'ふぁ':'fa','ふぃ':'fi','ふぇ':'fe','ふぉ':'fo','しぇ':'she','じぇ':'je','ちぇ':'che',
  'てぃ':'ti','でぃ':'di','とぅ':'tu','どぅ':'du','つぁ':'tsa','つぃ':'tsi','つぇ':'tse','つぉ':'tso'
};
const ROMAJI_CHARS_={
  'あ':'a','い':'i','う':'u','え':'e','お':'o','か':'ka','き':'ki','く':'ku','け':'ke','こ':'ko',
  'が':'ga','ぎ':'gi','ぐ':'gu','げ':'ge','ご':'go','さ':'sa','し':'shi','す':'su','せ':'se','そ':'so',
  'ざ':'za','じ':'ji','ず':'zu','ぜ':'ze','ぞ':'zo','た':'ta','ち':'chi','つ':'tsu','て':'te','と':'to',
  'だ':'da','ぢ':'ji','づ':'zu','で':'de','ど':'do','な':'na','に':'ni','ぬ':'nu','ね':'ne','の':'no',
  'は':'ha','ひ':'hi','ふ':'fu','へ':'he','ほ':'ho','ば':'ba','び':'bi','ぶ':'bu','べ':'be','ぼ':'bo',
  'ぱ':'pa','ぴ':'pi','ぷ':'pu','ぺ':'pe','ぽ':'po','ま':'ma','み':'mi','む':'mu','め':'me','も':'mo',
  'や':'ya','ゆ':'yu','よ':'yo','ら':'ra','り':'ri','る':'ru','れ':'re','ろ':'ro','わ':'wa','を':'o',
  'ん':'n','ゔ':'vu','ぁ':'a','ぃ':'i','ぅ':'u','ぇ':'e','ぉ':'o','ゎ':'wa'
};
function kanaToRomaji_(value){
  const kana=normalizeStudentSearch_(value);
  let out='',smallTsu=false;
  for(let i=0;i<kana.length;i++){
    const ch=kana[i];
    if(ch==='っ'){smallTsu=true;continue}
    if(ch==='ー'){
      const vowel=(out.match(/[aeiou]$/)||[])[0];
      if(vowel)out+=vowel;
      continue;
    }
    const pair=ROMAJI_PAIRS_[kana.slice(i,i+2)];
    let roma=pair||ROMAJI_CHARS_[ch]||ch;
    if(pair)i++;
    if(smallTsu){
      if(roma.startsWith('ch'))out+='t';
      else if(/^[bcdfghjklmpqrstvwxyz]/.test(roma))out+=roma[0];
      smallTsu=false;
    }
    out+=roma;
  }
  return out;
}
function filtered(){const sc=$('schoolFilter').value, q=normalizeStudentSearch_($('nameFilter').value);const list=students.filter(s=>{const kana=s.kana||s.furigana||'';const values=[s.id,s.name,kana].map(normalizeStudentSearch_);values.push(kanaToRomaji_(kana));return(sc==='全校舎'||s.school===sc)&&gradeMatch(s.grade)&&(!q||values.some(v=>v.includes(q)))});list.sort((a,b)=>{const d=gradeRank(a.grade)-gradeRank(b.grade); if(d) return sortMode==='desc'?-d:d; return a.name.localeCompare(b.name,'ja')});return list}
function syncStudentListVisibility(){
  const area=$('studentList');
  const btn=$('toggleStudentListBtn');
  area.classList.toggle('hidden',!studentListVisible);
  if(btn){
    btn.textContent=studentListVisible?'生徒リストを隠す':'生徒全員表示';
    btn.setAttribute('aria-expanded',String(studentListVisible));
    btn.classList.toggle('is-expanded',studentListVisible);
  }
  ['selectVisibleBtn','clearVisibleBtn','invertVisibleBtn'].forEach(id=>{
    const action=$(id);
    if(action)action.disabled=!studentListVisible;
  });
}
function renderStudents(){
  const list=studentListVisible?filtered():[];
  $('listCount').textContent=`${list.length}人表示 / ${students.length}人取得`;
  syncStudentListVisibility();
  $('studentList').innerHTML=studentListVisible
    ?(list.map(s=>`<div class="studentRow ${selected.has(s.id)?'selected':''}" data-id="${escapeHTML(s.id)}"><input type="checkbox" ${selected.has(s.id)?'checked':''}><b>${escapeHTML(s.name)}</b><span class="gradeBadge ${gradeClass(s.grade)}">${escapeHTML(s.grade)}</span><span>${escapeHTML(s.school)}</span></div>`).join('')||'<div class="muted" style="padding:12px">該当する生徒がいません。</div>')
    :'';
  if(studentListVisible)document.querySelectorAll('.studentRow').forEach(r=>r.onclick=()=>toggleStudent(r.dataset.id));
  renderSelected();
}
function toggleStudentList(){
  if(studentListVisible){
    studentListVisible=false;
  }else{
    // The label promises every student; reset only filters, never selected recipients.
    $('schoolFilter').value='全校舎';
    $('nameFilter').value='';
    activeGrades=new Set(['全生徒']);
    renderGradeButtons();
    studentListVisible=true;
  }
  renderStudents();
}
function showFilteredStudents(){
  if(activeGrades.size===0){activeGrades=new Set(['全生徒']);renderGradeButtons()}
  studentListVisible=true;
  renderStudents();
}
function toggleStudent(id){const s=students.find(x=>x.id===id); if(!s)return; selected.has(id)?selected.delete(id):selected.set(id,s); renderStudents()}
function renderSelected(){const arr=[...selected.values()];$('selectedCount').textContent=`${arr.length}人`; $('selectedSummary').classList.add('hidden'); $('selectedList').innerHTML=arr.length?arr.map(s=>`<div class="selectedItem"><span class="badge ${gradeClass(s.grade)}">${s.grade}</span><b>${s.name}さん</b><span>${s.school}</span><button class="chipX" title="解除" onclick="selected.delete('${s.id}');renderStudents();updatePreview()">×</button></div>`).join(''):'<span class="muted">まだ選択されていません。</span>'}
function decideSelection(){studentListVisible=false;activeGrades=new Set(['全生徒']);$('nameFilter').value='';renderGradeButtons();renderStudents();updatePreview();}
function isFreeTemplate(template=currentTemplate){
  return String(template?.id||'').toLowerCase()==='free'||String(template?.name||template?.title||'').trim()==='自由記述';
}
function defaultTemplateBody(template){
  return isFreeTemplate(template)?'':String(template?.body||'');
}
function syncBodyEditorMode(preserveEditor=false){
  const free=isFreeTemplate();
  $('bodyEditor').classList.toggle('freeBodyMode',free);
  if(!free||!preserveEditor){freePreviewVisible=false;freeCompleteFolded=false}
  $('templatePreview').classList.toggle('hidden',free&&!freePreviewVisible);
  if(free)$('bodyEditor').classList.toggle('hidden',freePreviewVisible);
  else if(!preserveEditor)$('bodyEditor').classList.add('hidden');
  const folded=free&&freeCompleteFolded;
  $('bodyEditor').classList.toggle('freeCompleteFolded',folded);
  const complete=$('saveBodyBtn');
  complete.classList.toggle('hidden',folded);
  complete.textContent=free?'入力完了':'本文をプレビューへ反映';
  complete.classList.toggle('bodyCompleteBtn',free);
  const fold=$('foldCompleteBtn');
  fold.classList.toggle('hidden',!free);
  fold.textContent=folded?'＋ 入力完了を表示':'−';
  fold.setAttribute('aria-expanded',String(free&&!folded));
  fold.setAttribute('aria-label',folded?'入力完了ボタンを表示':'入力完了ボタンを折りたたむ');
  fold.title=folded?'入力完了ボタンを表示':'入力完了ボタンを折りたたむ';
  $('bodyInput').placeholder=free?'本文を入力してください':'';
}
function toggleCompleteFold(){
  if(!isFreeTemplate()||freePreviewVisible)return;
  freeCompleteFolded=!freeCompleteFolded;
  syncBodyEditorMode(true);
}
function completeBodyInput(){
  if(isFreeTemplate()){
    freePreviewVisible=true;
    syncBodyEditorMode(true);
    updatePreview();
    $('preview').focus();
  }else{
    updatePreview();
  }
}
function editBodyInput(){
  if(isFreeTemplate()){
    freePreviewVisible=false;
    syncBodyEditorMode(true);
    $('bodyInput').focus();
  }else{
    $('bodyEditor').classList.toggle('hidden');
  }
}
function applyTemplate({preserveDraft=false,preserveEditor=false}={}){
  const id=$('templateSelect').value;
  currentTemplate=templates.find(t=>t.id===id);
  if(!currentTemplate)return;
  if(!preserveDraft){
    $('subjectInput').value=String(currentTemplate.subject||'');
    $('bodyInput').value=defaultTemplateBody(currentTemplate);
  }
  syncBodyEditorMode(preserveEditor);
  updatePreview();
}
function refreshTemplateChoices(list){
  const previous=currentTemplate;
  const previousId=$('templateSelect').value;
  const draftEdited=previous&&($('subjectInput').value!==String(previous.subject||'')||$('bodyInput').value!==defaultTemplateBody(previous));
  templates=list||[];
  $('templateSelect').innerHTML=templates.map(t=>`<option value="${escapeHTML(t.id)}">${escapeHTML(t.name)}</option>`).join('');
  const sameSelection=previous&&templates.some(t=>t.id===previousId);
  if(sameSelection)$('templateSelect').value=previousId;
  applyTemplate({preserveDraft:!!(sameSelection&&draftEdited),preserveEditor:!!sameSelection});
}
function previewPhone(){const arr=[...selected.values()]; if(arr.length===1){return arr[0].school==='大手町校'?'0568-27-9581':'0568-41-8937'} return '各生徒の校舎電話番号が入ります'}
function escapeHTML(s){return String(s||'').replace(/[&<>"]/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;'}[ch]||ch))}
function makeBody(){let b=$('bodyInput').value||''; const d=$('dateInput').value; const t=timeText(); const arr=[...selected.values()]; const sample=arr.length>=2?'__EACH_STUDENT_NAME__':(arr[0]?.name||'山田太郎'); const dateFull=jpShort(d); const weekday=W[new Date(d+'T00:00:00').getDay()]; return b.replaceAll('{{日付}}（{{曜日}}）',dateFull).replaceAll('{{日付}}{{曜日}}',dateFull).replaceAll('{{生徒名}}',sample).replaceAll('{{日付}}',dateFull).replaceAll('{{曜日}}',weekday).replaceAll('{{時間帯}}',t).replaceAll('{{電話番号}}',previewPhone())}
function updatePreview(){ if(isFreeTemplate()&&!freePreviewVisible)return; const raw=makeBody(); const html=escapeHTML(raw).replaceAll('__EACH_STUDENT_NAME__','<span class="previewPlaceholder">〈各々の生徒名が入ります〉</span>'); $('preview').innerHTML=html }
function buildAttachments(){return Promise.all(files.map(f=>new Promise((res,rej)=>{const r=new FileReader();r.onload=()=>res({name:f.name,type:f.type,data:r.result.split(',')[1]});r.onerror=rej;r.readAsDataURL(f)})))}

const GRADE_OPTIONS=['全生徒','全小学生','全中学生','全高校生','小1','小2','小3','小4','小5','小6','中1','中2','中3','高1','高2','高3'];
function renderGradeButtons(){
  const box=$('gradeButtons');
  box.innerHTML=GRADE_OPTIONS.map(g=>`<button type="button" class="gradeBtn ${activeGrades.has(g)?'active':''}" data-grade="${g}">${g}</button>`).join('');
  box.querySelectorAll('.gradeBtn').forEach(btn=>btn.onclick=()=>toggleGrade(btn.dataset.grade));
}
function toggleGrade(g){
  if(g==='全生徒'){
    if(activeGrades.has('全生徒')&&studentListVisible) activeGrades.clear();
    else activeGrades=new Set(['全生徒']);
  }else{
    activeGrades.delete('全生徒');
    activeGrades.has(g)?activeGrades.delete(g):activeGrades.add(g);
  }
  studentListVisible=activeGrades.size>0;
  renderGradeButtons();
  renderStudents();
}

async function load(){
  ensureDeliveryLogButton();
  $('dateInput').value=today();
  setInitialTimeSlot();
  syncDate();
  renderGradeButtons();
  renderStudents();

  // Ver.31.2.2：まずブラウザ保存の生徒一覧を即表示し、裏で最新を取得します。
  const cached = localStorage.getItem('step_students_v314_roman');
  if(cached){
    try{
      students = JSON.parse(cached) || [];
      renderStudents();
    }catch(e){}
  }

  const cachedTemplates = localStorage.getItem('step_templates_v313');
  if(cachedTemplates){
    try{
      refreshTemplateChoices(JSON.parse(cachedTemplates)||[]);
    }catch(e){}
  }

  // Ver.31.6：テンプレート・生徒・欠席を同時に確認する。
  // どれか1つのApps Script通信が遅くても、他の表示開始を待たせない。
  api.getTemplates().then(list=>{
    refreshTemplateChoices(list||[]);
    localStorage.setItem('step_templates_v313', JSON.stringify(templates));
  }).catch(e=>{
    if(!templates.length) alert('テンプレートの読み込みに失敗しました：'+e.message);
  });

  api.getStudents().then(list=>{
    students=list||[];
    localStorage.setItem('step_students_v314_roman', JSON.stringify(students));
    renderStudents();
  }).catch(e=>{ if(!students.length) alert(e.message); });

  // 端末保存の欠席一覧は即表示し、サーバーの軽量スナップショットを並行確認する。
  loadAbsences().catch(()=>{});
}
function syncDate(){ $('dateDisplay').value=fmtDate($('dateInput').value) }
function openNativeDate(){ $('dateInput').showPicker?.(); $('dateInput').click() }

/* 未到着メール専用：最後の送信確認の前に、当日の連絡を確認する。 */
function isNonarrivalPayload_(payload){
  return payload.templateId==='mada'||/まだお見えになっておりません|未到着連絡/.test(String(payload.subject||''));
}
function japanDateKey_(now=new Date()){
  return new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Tokyo',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now)
    .filter(p=>['year','month','day'].includes(p.type)).reduce((o,p)=>(o[p.type]=p.value,o),{});
}
function absenceNameMatches_(student,item){
  const name=normalizeStudentSearch_(item.name).replace(/(?:さん|様|くん|君)$/,'');
  if(!name)return false;
  const names=[student.name,student.kana,student.furigana].map(normalizeStudentSearch_).filter(Boolean);
  return names.some(n=>n===name||(Math.min(n.length,name.length)>=2&&(n.includes(name)||name.includes(n))));
}
function isLineAbsence_(item){return /公式LINE/.test(String(item.kind||''));}
function isOtemachiLine_(item){return String(item.other||'').includes('大手町校公式LINE：');}
function lineChatUrl_(item){return isOtemachiLine_(item)?'https://chat.line.biz/account/@304hnsyx':'https://chat.line.biz/U4ec286ef731d320a710bfa6cc796b713';}
function lineMark_(item){return `<a class="lineMark" href="${lineChatUrl_(item)}" target="_blank" rel="noopener noreferrer" aria-label="${isOtemachiLine_(item)?'大手町校専用':'本体'}公式LINEを開く" title="公式LINEを開く">${isOtemachiLine_(item)?'大手町LINE':'LINE'}</a>`;}
function lineOriginalAttrs_(item){return `data-line-original="1" data-line-channel="${isOtemachiLine_(item)?'otemachi':'main'}" data-line-row="${escapeHTML(String(item.row||''))}" data-line-name="${escapeHTML(item.name||'')}" data-line-received="${escapeHTML(item.receivedLabel||'')}"`;}
function lineOriginalPanel_(){return '<div class="lineOriginalPanel"></div>';}
function lineStaffToken_(){
 try{
  const saved=JSON.parse(localStorage.getItem('stepStaffAppAuth')||'null');
  return String(saved?.systemPortalSessionToken||saved?.gradeSessionToken||'');
 }catch{return '';}
}

const LINE_GOOGLE_SESSION_KEY='step_message_google_session_v1';
const LINE_GOOGLE_CLIENT_ID='834800896732-av8egscri3s3osls070g04lrr5v12nq2.apps.googleusercontent.com';
const LINE_EDGE='https://jbiolkvegexkqjcwtyye.supabase.co/functions/v1/step-line-attendance-v1';
let googleAuthMemory_=null,googleInit_=false,googleAuthBusy_=false,googleLoginStarted_=false;
function googleSession_(){
 try{
  const v=JSON.parse(localStorage.getItem(LINE_GOOGLE_SESSION_KEY)||'null')||googleAuthMemory_;
  return v&&/^[a-f0-9]{64}$/.test(v.token)&&Date.parse(v.expiresAt)>Date.now()?v:null;
 }catch{return googleAuthMemory_&&Date.parse(googleAuthMemory_.expiresAt)>Date.now()?googleAuthMemory_:null;}
}
function lineAuthPayload_(){return {systemPortalSessionToken:lineStaffToken_(),googleSessionToken:googleSession_()?.token||''};}
function lineAuthKey_(){const a=lineAuthPayload_();return a.systemPortalSessionToken+'|'+a.googleSessionToken;}
function hasLineAuth_(){const a=lineAuthPayload_();return !!(a.systemPortalSessionToken||a.googleSessionToken);}
function googleAuthStatus_(text,showButton=false,showLogout=false){
 const box=$('lineGoogleAuth'),state=$('lineGoogleStatus'),button=$('lineGoogleButton'),logout=$('lineGoogleLogout');
 if(!box||!state||!button||!logout)return;
 box.hidden=!text&&!showButton&&!showLogout;
 state.textContent=text;button.hidden=!showButton;logout.hidden=!showLogout;
}
async function googleAuthPost_(action,body){
 const r=await fetch(LINE_EDGE+'?action='+action,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(20000),cache:'no-store'});
 return r.json();
}
function clearGoogleSession_(){
 googleAuthMemory_=null;
 try{localStorage.removeItem(LINE_GOOGLE_SESSION_KEY);}catch{}
 window.dispatchEvent(new Event('stepLineAuthChanged'));
}
async function acceptGoogleCredential_(response){
 if(googleAuthBusy_||!response?.credential)return;
 googleAuthBusy_=true;googleAuthStatus_('Google認証を確認中…',false,false);
 try{
  const r=await googleAuthPost_('googleLogin',{credential:response.credential});
  if(!r.ok||!/^[a-f0-9]{64}$/.test(r.token)||!(Date.parse(r.expiresAt)>Date.now())){
   googleAuthStatus_('許可されたGoogleアカウントを選択してください。',true,false);return;
  }
  googleAuthMemory_={token:r.token,expiresAt:r.expiresAt};
  try{localStorage.setItem(LINE_GOOGLE_SESSION_KEY,JSON.stringify(googleAuthMemory_));}catch{}
  googleAuthStatus_('Google認証済み',false,true);
  window.dispatchEvent(new Event('stepLineAuthChanged'));
 }catch{googleAuthStatus_('Google認証に失敗しました。再試行してください。',true,false);}
 finally{googleAuthBusy_=false;}
}
function setupGoogleIdentity_(auto=true){
 const start=()=>{
  if(!window.google?.accounts?.id)return;
  if(!googleInit_){
   google.accounts.id.initialize({client_id:LINE_GOOGLE_CLIENT_ID,callback:acceptGoogleCredential_,auto_select:true,use_fedcm_for_prompt:true,use_fedcm_for_button:false,context:'signin'});
   google.accounts.id.renderButton($('lineGoogleButton'),{theme:'outline',size:'medium',text:'signin_with',locale:'ja'});
   googleInit_=true;
  }
  if(auto&&!googleLoginStarted_&&!googleSession_()){googleLoginStarted_=true;google.accounts.id.prompt();}
 };
 googleAuthStatus_('Googleアカウントで自動認証します',true,false);
 if(window.google?.accounts?.id){start();return;}
 const old=$('lineGoogleIdentityScript');if(old)return;
 const script=document.createElement('script');script.id='lineGoogleIdentityScript';script.src='https://accounts.google.com/gsi/client';script.async=true;script.onload=start;script.onerror=()=>{script.remove();googleAuthStatus_('Google認証を読み込めません。ページを更新してください。',false,false);};document.head.append(script);
}
async function initLineGoogleAuth_(){
 const session=googleSession_();
 if(session){
  googleAuthStatus_('Google認証を確認中…',false,false);
  try{
   const r=await googleAuthPost_('googleSession',{googleSessionToken:session.token});
   if(r.ok){googleAuthStatus_('Google認証済み',false,true);return;}
   if(r.code==='LOGIN_REQUIRED')clearGoogleSession_();
   else {googleAuthStatus_('Google認証を再確認中',false,true);return;}
  }catch{googleAuthStatus_('Google認証を再確認中',false,true);return;}
 }
 if(!lineStaffToken_())setupGoogleIdentity_();
}
function lineAuthRejected_(){
 if(googleSession_()){clearGoogleSession_();googleLoginStarted_=false;}
 setupGoogleIdentity_();
}
async function logoutLineGoogle_(){
 const session=googleSession_();
 if(session){try{await googleAuthPost_('googleLogout',{googleSessionToken:session.token});}catch{}}
 clearGoogleSession_();try{window.google?.accounts?.id?.disableAutoSelect();}catch{}
 googleLoginStarted_=true;setupGoogleIdentity_(false);
}

function lineLoginMessage_(panel){
 panel.innerHTML='<p>Google認証後に原文を表示します。公式LINEへのログインは不要です。</p><button type="button" class="lineOriginalRetry">再確認</button>';setupGoogleIdentity_();
}
function unknownLine_(item){
 return isLineAbsence_(item)&&(/生徒名要確認/.test(String(item.name||''))||/校舎要確認/.test(String(item.school||'')));
}
function linePreview_(){return '<span class="lineSenderName">登録名確認中…</span><span class="linePreviewText" aria-live="polite">原文確認中…</span>';}
const lineOriginalRequests_=new WeakMap();
async function requestLineOriginal_(details,force=false){
 const token=lineAuthKey_();
 if(!hasLineAuth_()){setupGoogleIdentity_();return {ok:false,code:'LOGIN_REQUIRED'};}
 const previous=lineOriginalRequests_.get(details);
 if(previous&&previous.token===token&&!force&&Date.now()-previous.at<30000)return previous.promise;
 const promise=(async()=>{
  const response=await fetch('https://jbiolkvegexkqjcwtyye.supabase.co/functions/v1/step-line-attendance-v1?action=original&channel='+encodeURIComponent(details.dataset.lineChannel),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...lineAuthPayload_(),row:Number(details.dataset.lineRow),name:details.dataset.lineName,receivedLabel:details.dataset.lineReceived}),signal:AbortSignal.timeout(35000),cache:'no-store'});
  const result=await response.json();
  if(lineAuthKey_()!==token)return {ok:false,code:'LOGIN_REQUIRED'};
   if(response.status===401){lineAuthRejected_();return {ok:false,code:'LOGIN_REQUIRED'};}
  return result;
 })();
 lineOriginalRequests_.set(details,{at:Date.now(),promise,token});
 try{return await promise;}catch(e){lineOriginalRequests_.delete(details);throw e;}
}
function updateLineSender_(details,result){
 const span=details.querySelector('.lineSenderName');if(span){span.textContent=result.displayName?result.displayName:'登録名未確認';span.title=span.textContent;}
}
async function previewLineOriginal_(details){
 const span=details.querySelector('.linePreviewText');if(!span)return;
 try{
  const result=await requestLineOriginal_(details);
  if(!details.isConnected)return;
  updateLineSender_(details,result);
  span.textContent=result.ok&&typeof result.text==='string'?result.text:result.code==='LOGIN_REQUIRED'?'Google認証後に表示':result.code==='NOT_STORED'?'原文未保存（LINEで確認）':result.code==='NO_MATCH'?'一覧を更新してください':'原文はクリックして再確認';
 }catch(e){if(details.isConnected)span.textContent='原文はクリックして再確認';}
}
function previewUnknownLines_(root){
 if(!root?.querySelectorAll)return;
 const items=[...root.querySelectorAll('details[data-line-original]')].filter(d=>d.querySelector('.linePreviewText'));
 // 同時接続を増やし過ぎず、各原文は認証済みAPIから取得する。
 const queue=[...items];
 const worker=async()=>{while(queue.length){const d=queue.shift();if(d?.isConnected)await previewLineOriginal_(d);}};
 Promise.all(Array.from({length:Math.min(3,queue.length)},worker)).catch(()=>{});
}
function renderLineAssignment_(panel,details,result){
 const form=document.createElement('form');form.className='lineAssignment';
 const label=document.createElement('strong');label.textContent='生徒を指定して登録';
 const search=document.createElement('input');search.type='search';search.placeholder='氏名・生徒番号で検索';search.setAttribute('aria-label','生徒を検索');
 const select=document.createElement('select');select.setAttribute('aria-label','登録する生徒');select.required=true;
 const button=document.createElement('button');button.type='submit';button.textContent='この生徒として登録';
 const status=document.createElement('p');status.setAttribute('role','status');status.className='lineAssignStatus';
 const suggestions=Array.isArray(result.suggestedStudentIds)?result.suggestedStudentIds.map(String):[];
 const all=students.filter(s=>s.id&&s.name).slice().sort((a,b)=>String(a.name).localeCompare(String(b.name),'ja'));
 function fill(){
  const prior=select.value,q=normalizeStudentSearch_(search.value);
  const options=all.filter(s=>!q||[s.name,s.id,s.kana,s.furigana,s.school].some(v=>normalizeStudentSearch_(v||'').includes(q)));
  select.replaceChildren(new Option('生徒を選択',''));
  for(const s of options)select.add(new Option([s.school,s.grade,s.name,'('+s.id+')'].filter(Boolean).join(' '),String(s.id)));
  const choice=prior||(suggestions.length===1?suggestions[0]:'');
  if(options.some(s=>String(s.id)===choice))select.value=choice;
  button.disabled=!select.value;
 }
 search.addEventListener('input',fill);select.addEventListener('change',()=>{button.disabled=!select.value;});fill();
 form.append(label,search,select,button,status);
 if(!result.stableSender){const note=document.createElement('small');note.textContent='以前の連絡は今回の生徒を登録し、次回の連絡で紐づけを確定します。';form.append(note);}
 form.addEventListener('submit',async e=>{
  e.preventDefault();if(!select.value||button.disabled)return;
  const token=lineStaffToken_();
  if(!token){status.textContent='スタッフログインが必要です。';return;}
  button.disabled=true;search.disabled=true;select.disabled=true;status.textContent='登録中…';
  try{
   const response=await fetch('https://jbiolkvegexkqjcwtyye.supabase.co/functions/v1/step-line-attendance-v1?action=assignStudent&channel='+encodeURIComponent(details.dataset.lineChannel),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({systemPortalSessionToken:token,row:Number(details.dataset.lineRow),name:details.dataset.lineName,receivedLabel:details.dataset.lineReceived,studentId:select.value}),signal:AbortSignal.timeout(35000),cache:'no-store'});
   const r=await response.json();if(!r.ok)throw Error('登録失敗');
   const msg=r.studentName+'さんとして登録しました。'+(r.pending?'次回の連絡で紐づけを確定してください。':r.linkedCount>1?'複数生徒のため、本文で区別できないときは要確認になります。':r.stable?'次回から自動照合します。':'今回の連絡を更新しました。');
   if(details.closest('#nonarrivalCheckModal'))$('nonarrivalCancelBtn')?.click();
   try{await loadAbsences({refreshSource:true,skipLocal:true});}catch(e){}
   const target=$('absenceAutoStatus');if(target)target.textContent=msg;status.textContent=msg;
  }catch(e){status.textContent='登録できませんでした。更新して再試行してください。';search.disabled=false;select.disabled=false;button.disabled=false;}
 });
 panel.append(form);
}
async function showLineOriginal_(details,force=false){
 const panel=details?.querySelector('.lineOriginalPanel');if(!panel||!details.open)return;
 const ticket=String(Number(details.dataset.loadTicket||0)+1);details.dataset.loadTicket=ticket;
 panel.textContent='原文を取得しています…';
 try{
  const result=await requestLineOriginal_(details,force);
  if(!details.open||details.dataset.loadTicket!==ticket||!details.isConnected)return;
  if(result.code==='LOGIN_REQUIRED'){lineLoginMessage_(panel);return;}
  updateLineSender_(details,result);
  if((result.ok&&typeof result.text==='string')||result.code==='NOT_STORED'){
   const span=details.querySelector('.linePreviewText');if(span&&result.ok)span.textContent=result.text;
   panel.replaceChildren();
   const sender=document.createElement('strong');sender.className='lineFullSender';sender.textContent='LINE登録名：'+(result.displayName||'未確認');panel.append(sender);
   const original=document.createElement('p');original.className='lineOriginalText';original.textContent=result.ok?result.text:'原文保存開始前の連絡です。LINEマークから確認できます。';panel.append(original);
   if(result.canAssign)renderLineAssignment_(panel,details,result);
   return;
  }
  if(result.code==='NO_MATCH'){panel.textContent='連絡の更新・取り消しがありました。一覧を更新してください。';return;}
  throw Error('original unavailable');
 }catch(e){if(details.open&&details.dataset.loadTicket===ticket&&details.isConnected){panel.innerHTML='原文を取得できませんでした。 <button type="button" class="lineOriginalRetry">再試行</button>';}}
}
document.addEventListener('toggle',event=>{
 const d=event.target;if(!d?.matches?.('details[data-line-original]'))return;
 if(d.open)showLineOriginal_(d);else{d.dataset.loadTicket=String(Number(d.dataset.loadTicket||0)+1);const p=d.querySelector('.lineOriginalPanel');if(p)p.replaceChildren();}
},true);
document.addEventListener('click',event=>{
 const btn=event.target.closest?.('.lineOriginalRetry');if(btn){event.preventDefault();event.stopPropagation();showLineOriginal_(btn.closest('details[data-line-original]'),true);}
 if(event.target.closest?.('.lineMark'))event.stopPropagation();
});
function absenceKindShort_(item){return String(item.kind||'連絡あり').replace(/（公式LINE[^）]*）/g,'').trim()||'連絡あり';}
function findTodayAbsenceWarnings_(items,recipients,now=new Date()){
  const day=japanDateKey_(now);
  return items.filter(item=>{
    const m=String(item.dateLabel||'').match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})/);
    return m ? m[1]===day.year&&m[2].padStart(2,'0')===day.month&&m[3].padStart(2,'0')===day.day : item.isToday===true;
  }).flatMap(item=>{
    const unknown=isLineAbsence_(item)&&/生徒名要確認/.test(String(item.name||''));
    if(unknown){
      const campus=String(item.school||'').match(/神領|大手町/)?.[0];
      const possible=recipients.some(s=>!campus||!String(s.school||'').match(/神領|大手町/)||String(s.school).includes(campus));
      return possible?[{student:null,item}]:[];
    }
    return recipients.filter(student=>absenceNameMatches_(student,item)).map(student=>({student,item}));
  });
}
async function checkNonarrivalContacts_(recipients){
  try{
    const snapshot=await requestAbsenceData_(true);
    if(!snapshot||snapshot.ok!==true||snapshot.skipped||!Array.isArray(snapshot.items))throw new Error('元データの最新確認ができませんでした');
    renderAbsences(snapshot,{confirmed:true});
    rememberAbsenceSnapshot_(normalizeAbsenceSnapshot_(snapshot));
    return {formChecked:snapshot.lineAIReview?.ok===true,matches:findTodayAbsenceWarnings_(snapshot.items,recipients)};
  }catch(e){
    return {formChecked:false,matches:[]};
  }
}
async function showNonarrivalCheck_(recipients){
  $('status').textContent='当日の欠席・遅刻・早退連絡を確認中です…';
  const result=await checkNonarrivalContacts_(recipients);
  $('status').textContent='';
  if(result.formChecked&&!result.matches.length)return true;
  return new Promise(resolve=>{
    let modal=$('nonarrivalCheckModal');
    if(!modal){
      modal=document.createElement('div');modal.id='nonarrivalCheckModal';
      modal.className='confirmOverlay hidden';document.body.appendChild(modal);
    }
    const matches=result.matches;
    modal.innerHTML=`<section class="confirmDialog nonarrivalCheckDialog" role="dialog" aria-modal="true" aria-labelledby="nonarrivalCheckTitle">
      <h2 id="nonarrivalCheckTitle">当日の連絡にご注意ください</h2>
      <p class="confirmWarning">${result.formChecked?'欠席・遅刻・早退の連絡があります。確認のうえ送信してください。':'当日の連絡に未確認情報があります。確認のうえ送信してください。'}</p>
      ${matches.length?'<div class="nonarrivalCheckTally"><strong>要確認 <b>'+matches.length+'</b>件</strong><span id="nonarrivalReviewedCount" aria-live="polite">確認済 0 / '+matches.length+'件</span></div>':''}
      <div class="nonarrivalCheckContent">
        ${matches.length?`<ul class="nonarrivalMatches">${matches.map(({student,item},index)=>`<li class="nonarrivalCheckRow"><label class="warningCheck" title="この連絡を確認済みにする"><input type="checkbox" class="warningReviewCheck" aria-label="${index+1}件目の連絡を確認済みにする"><span>確認</span></label><div class="warningCheckMessage">${isLineAbsence_(item)?`<details class="warningLine" ${lineOriginalAttrs_(item)}><summary><span class="warningName">${escapeHTML(student?student.name+'さん':'要確認')}</span>${!student?linePreview_():''}<span class="nonarrivalKind">${escapeHTML(absenceKindShort_(item))}</span><span class="nonarrivalMeta">${lineMark_(item)} ${escapeHTML(item.receivedLabel||'')} <span class="lineAbsenceExpand" aria-hidden="true">▾</span></span></summary>${lineOriginalPanel_()}</details>`:`<div class="warningForm"><span class="warningName">${escapeHTML(student?student.name+'さん':'生徒名未確認')}</span><span class="nonarrivalKind">${escapeHTML(absenceKindShort_(item))}</span><span class="nonarrivalMeta">欠席連絡フォーム ${escapeHTML(item.receivedLabel||'')}</span></div>`}</div></li>`).join('')}</ul>`:''}
      </div>
      <div class="confirmActions">
        <button id="nonarrivalCancelBtn" type="button" class="confirmCancelBtn">送信キャンセルをして確認する</button>
        <button id="nonarrivalContinueBtn" type="button" class="confirmSendBtn">確認できているので、送信画面にすすむ</button>
      </div>
      </section>`;
        const checkboxes=[...modal.querySelectorAll('.warningReviewCheck')];
    const updateReviewCount=()=>{
      const checked=checkboxes.filter(c=>c.checked).length;
      const counter=modal.querySelector('#nonarrivalReviewedCount');if(counter)counter.textContent='確認済 '+checked+' / '+checkboxes.length+'件';
      for(const c of checkboxes)c.closest('.nonarrivalCheckRow')?.classList.toggle('reviewed',c.checked);
    };
    checkboxes.forEach(c=>c.addEventListener('change',updateReviewCount));
    const cancel=$('nonarrivalCancelBtn'), next=$('nonarrivalContinueBtn');
    const previousFocus=document.activeElement, previousOverflow=document.body.style.overflow;
    let settled=false;
    const finish=ok=>{
      if(settled)return;settled=true;
      document.removeEventListener('keydown',keydown,true);modal.classList.add('hidden');modal.querySelectorAll('details[data-line-original]').forEach(d=>{d.open=false;d.querySelector('.lineOriginalPanel')?.replaceChildren();d.querySelector('.linePreviewText')?.replaceChildren();});modal.innerHTML='';
      document.body.style.overflow=previousOverflow;
      if(previousFocus?.isConnected)previousFocus.focus();
      resolve(ok);
    };
    const keydown=e=>{if(e.key==='Escape'){e.preventDefault();finish(false)}else if(e.key==='Enter'&&e.target!==cancel&&e.target!==next&&e.target?.tagName!=='A'&&!e.target?.closest?.('.lineAssignment')){e.preventDefault()}};
    cancel.onclick=()=>finish(false);next.onclick=()=>finish(true);
    document.addEventListener('keydown',keydown,true);document.body.style.overflow='hidden';modal.classList.remove('hidden');previewUnknownLines_(modal);
    requestAnimationFrame(()=>cancel.focus());
  });
}

function showConfirm(delivery=null,payload=null,recipients=null){
  const arr=recipients||[...selected.values()];
  const title=payload?payload.subject:$('subjectInput').value;
  const attachments=payload?payload.attachments:files;
  const confirmTemplate=payload?(templates.find(t=>t.id===payload.templateId)||(currentTemplate?.id===payload.templateId?currentTemplate:{id:payload.templateId})):currentTemplate;
  const showFreeBody=isFreeTemplate(confirmTemplate);
  const freeBody=String(payload?payload.body??'':$('bodyInput').value??'');
  const d=jpShort(payload?payload.dateValue:$('dateInput').value);
  const t=payload?payload.timeText:timeText();
  const isTokkun=(payload?payload.templateId:(currentTemplate?.id||'')).includes('tokkun');
  const isNotArrived=title.includes('まだお見えになっておりません');
  const showDate=isTokkun||isNotArrived;
  const guideDateText=isTokkun?`${d} ${t}`:`本日 ${t}`;
  return new Promise(resolve=>{
    let modal=$('confirmModal');
    if(!modal){
      modal=document.createElement('div');
      modal.id='confirmModal';
      modal.className='confirmOverlay hidden';
      document.body.appendChild(modal);
    }
    modal.innerHTML=`<section class="confirmDialog" role="dialog" aria-modal="true" aria-labelledby="confirmTitle" aria-describedby="confirmWarning">
      ${delivery?'<div class="scheduledConfirmBanner">予約配信</div>':''}
      <h2 id="confirmTitle">${delivery?'予約内容の最終確認':'送信内容の最終確認'}</h2>
      <p id="confirmWarning" class="confirmWarning">内容を十分に確認してから送信してください</p>
      <div class="confirmMain${showFreeBody?' confirmMainFree':''}">
        <div class="confirmRecipients">
          <h3>送信先 <span>（${arr.length}名）</span></h3>
          <ul>${arr.map(s=>`<li><span class="gradeBadge ${gradeClass(s.grade)}">${escapeHTML(s.grade)}</span><strong>${escapeHTML(s.name)}さん</strong></li>`).join('')}</ul>
        </div>
        <dl class="confirmDetails">
          ${delivery?`<div><dt>予約配信日時</dt><dd class="scheduledTime">${escapeHTML(delivery.label)}（日本時間）</dd></div>`:''}
          <div><dt>送信件数</dt><dd class="confirmCount">${arr.length}件</dd></div>
          <div class="confirmSubject"><dt>件名</dt><dd>${escapeHTML(title)}</dd></div>
          <div class="confirmAttachments"><dt>添付ファイル（${attachments.length}件）</dt><dd>${attachments.length?attachments.map(f=>escapeHTML(f.name)).join('<br>'):'なし'}</dd></div>
          ${showDate?`<div><dt>案内日時</dt><dd>${escapeHTML(guideDateText)}</dd></div>`:''}
          ${showFreeBody?`<div class="confirmFreeBody"><dt id="confirmFreeBodyLabel">自由記述の本文</dt><dd class="confirmFreeBodyScroll" tabindex="0" role="region" aria-labelledby="confirmFreeBodyLabel">${freeBody.trim()?escapeHTML(freeBody):'（本文なし）'}</dd></div>`:''}
        </dl>
      </div>
      <div class="confirmActions">
        <button id="confirmCancelBtn" type="button" class="confirmCancelBtn">キャンセル</button>
        <button id="confirmSendBtn" type="button" class="confirmSendBtn">${delivery?'この内容で配信を予約する':'この内容で送信する'}</button>
      </div>
    </section>`;
    const cancelBtn=$('confirmCancelBtn');
    const sendBtn=$('confirmSendBtn');
    const previousFocus=document.activeElement;
    const previousOverflow=document.body.style.overflow;
    let settled=false;
    const finish=confirmed=>{
      if(settled)return;
      settled=true;
      sendBtn.disabled=true;
      document.removeEventListener('keydown',onKeydown,true);
      modal.classList.add('hidden');
      document.body.style.overflow=previousOverflow;
      if(previousFocus?.isConnected)previousFocus.focus();
      resolve(confirmed);
    };
    const onKeydown=e=>{
      if(e.key==='Escape'){
        e.preventDefault();
        finish(false);
      }else if(e.key==='Enter'){
        e.preventDefault();
      }
    };
    cancelBtn.onclick=()=>finish(false);
    sendBtn.onclick=()=>finish(true);
    document.addEventListener('keydown',onKeydown,true);
    document.body.style.overflow='hidden';
    modal.classList.remove('hidden');
    requestAnimationFrame(()=>cancelBtn.focus());
  });
}
function showSendProgress(){let m=$('sendModal'); if(!m){m=document.createElement('div');m.id='sendModal';m.className='modalOverlay';document.body.appendChild(m)} m.innerHTML=`<div class="modalBox"><h2>送信中です…</h2><div class="progressBar"><div></div></div><p>画面を閉じずにお待ちください。</p></div>`; m.classList.remove('hidden')}
function showSendResult(res){let m=$('sendModal'); if(!m){m=document.createElement('div');m.id='sendModal';m.className='modalOverlay';document.body.appendChild(m)} const sent=res?.sentCount||0; const errors=res?.errors||[]; const ok=errors.length===0; m.innerHTML=`<div class="modalBox ${ok?'success':'warn'}"><h2>${ok?'✅ 配信が完了しました':'⚠ 配信結果を確認してください'}</h2><div class="resultCount">送信成功：${sent}件</div><div class="resultCount">送信失敗：${errors.length}件</div>${errors.length?`<pre class="errorList">${errors.join('\n')}</pre>`:''}<button class="btn primary" onclick="document.getElementById('sendModal').classList.add('hidden')">OK</button></div>`; m.classList.remove('hidden')}
function createSendRequestId(){return `step-${Date.now().toString(36)}-${Math.random().toString(36).slice(2,12)}`}
function readSendRequests(){try{return JSON.parse(localStorage.getItem(SEND_LOG_STORAGE_KEY)||'[]')}catch(e){return[]}}
function rememberSendRequest(item){const list=readSendRequests().filter(x=>x.id!==item.id);list.unshift(item);localStorage.setItem(SEND_LOG_STORAGE_KEY,JSON.stringify(list.slice(0,20)))}
function stateClass(item){
  if(item.error||/失敗|不達|拒否|エラー|配信不可|bounce|blocked|failed|rejected|undelivered|invalid|spam|error/i.test(String(item.state||'')))return 'deliveryError';
  if(item.delivered||/配信完了|送信完了|delivered/i.test(String(item.state||'')))return 'deliveryOk';
  return 'deliveryPending';
}
function investigationNames(names){
  return (Array.isArray(names)?names:String(names||'').split('、')).map(name=>String(name).trim()).filter(Boolean);
}
function investigationSummary(result,expectedNames=[]){
  const items=Array.isArray(result?.items)?result.items:[];
  const groups={
    deliveryError:items.filter(item=>stateClass(item)==='deliveryError'),
    deliveryPending:items.filter(item=>stateClass(item)==='deliveryPending'),
    deliveryOk:items.filter(item=>stateClass(item)==='deliveryOk')
  };
  const normalize=name=>String(name||'').replace(/\s+/g,'');
  const loggedNames=new Set(items.map(item=>normalize(item.studentName)).filter(Boolean));
  const missing=investigationNames(expectedNames).filter(name=>!loggedNames.has(normalize(name)));
  const summary=`<div class="investigationCounts" aria-label="メール単位の配信記録">
    <div class="deliveryError"><b>${groups.deliveryError.length}件</b><span>失敗・要確認</span></div>
    <div class="deliveryPending"><b>${groups.deliveryPending.length}件</b><span>到達未確認</span></div>
    <div class="deliveryOk"><b>${groups.deliveryOk.length}件</b><span>配信完了</span></div>
  </div><p class="muted">メール単位の件数です。送信受付は未送信ではありません。</p>`;
  const missingBlock=missing.length?`<div class="deliveryUnknown"><b>個別ログなし：${missing.length}人</b><div>${missing.map(escapeHTML).join('、')}</div><small>同一メールアドレスへの送信、ログ反映待ちなどの場合があります。失敗と断定せず、配信履歴も確認してください。</small></div>`:'';
  if(!result?.found&&!items.length)return summary+missingBlock+'<div class="deliveryUnknown">送信記録はまだ見つかりません。少し待ってからもう一度確認してください。再送はまだ行わないでください。</div>';
  const rows=Object.values(groups).flat().map(item=>`<div class="deliveryItem ${stateClass(item)}"><b>${escapeHTML(item.studentName||'送信先')}</b><span>${escapeHTML(item.state||'到達未確認')}</span><small>${escapeHTML(item.sentAt||'')}</small>${item.error?`<div>${escapeHTML(item.error)}</div>`:''}</div>`).join('');
  return summary+missingBlock+rows;
}
async function investigateSend(requestId,targetId='sendInvestigationResult',expectedNames=[]){
  const target=$(targetId);
  if(target)target.innerHTML='<div class="muted">送信ログを調査しています…</div>';
  try{
    const result=await api.investigateSend(requestId);
    if(target)target.innerHTML=investigationSummary(result,expectedNames);
    return result;
  }catch(e){
    if(target)target.innerHTML=`<div class="deliveryUnknown">調査できませんでした：${escapeHTML(e.message||e)}</div>`;
    throw e;
  }
}
function showSendError(e,requestId){
  let m=$('sendInvestigationModal');
  if(!m){m=document.createElement('div');m.id='sendInvestigationModal';m.className='modalOverlay';document.body.appendChild(m)}
  // Separate from the send-progress modal so closing a report never interferes with an active send.
  $('sendModal')?.classList.add('hidden');
  const expectedNames=investigationNames(readSendRequests().find(item=>item.id===requestId)?.names);
  m.innerHTML=`<section class="modalBox warn sendInvestigationBox" role="dialog" aria-modal="true" aria-labelledby="sendInvestigationTitle">
    <header class="deliveryLogHead"><h2 id="sendInvestigationTitle">送信結果を確認</h2><button type="button" class="deliveryLogClose" aria-label="閉じる">×</button></header>
    <div class="sendInvestigationScroll" tabindex="0" aria-label="配信確認結果">
      <p>画面への送信結果の応答を確認できませんでした。実際には送信できている場合があります。</p>
      <details class="muted"><summary>通信エラーの詳細</summary><pre class="errorList">${escapeHTML(e.message||e)}</pre></details>
      <div id="sendInvestigationResult" aria-live="polite"><div class="deliveryUnknown">下のボタンで送信記録を確認できます。再送はまだ行わないでください。</div></div>
    </div>
    <footer class="modalActions sendInvestigationActions"><button id="investigateSendBtn" type="button" class="btn primary">送信できたかを調査する</button><button type="button" class="btn investigationClose">閉じる</button></footer>
  </section>`;
  const close=()=>{m.classList.add('hidden');$('sendBtn')?.focus()};
  m.querySelectorAll('.deliveryLogClose,.investigationClose').forEach(btn=>btn.onclick=close);
  m.onclick=event=>{if(event.target===m)close()};
  m.onkeydown=event=>{if(event.key==='Escape'){event.preventDefault();close()}};
  m.classList.remove('hidden');
  m.querySelector('.deliveryLogClose')?.focus();
  const btn=$('investigateSendBtn');
  btn.onclick=async()=>{
    if(btn.disabled)return;
    btn.disabled=true;btn.textContent='調査中…';
    try{await investigateSend(requestId,'sendInvestigationResult',expectedNames)}
    catch(ignore){}
    finally{btn.disabled=false;btn.textContent='送信ログを再確認'}
  };
}
async function showDeliveryLog(){let m=$('deliveryLogModal');if(!m){m=document.createElement('div');m.id='deliveryLogModal';m.className='modalOverlay';document.body.appendChild(m)}const list=readSendRequests();m.innerHTML=`<div class="modalBox deliveryLogModal" role="dialog" aria-modal="true" aria-labelledby="deliveryLogTitle"><div class="deliveryLogHead"><h2 id="deliveryLogTitle">この端末の送信ログ</h2><button type="button" class="deliveryLogClose" aria-label="送信ログを閉じる">×</button></div><div id="deliveryLogList">${list.length?list.map(x=>`<button class="deliveryLogRow" data-request-id="${escapeHTML(x.id)}"><b>${escapeHTML(x.names||'送信先')}</b><span>${escapeHTML(x.createdAt||'')}</span><small>結果を確認</small></button>`).join(''):'<div class="muted">この端末の送信記録はまだありません。</div>'}</div><button type="button" class="btn deliveryLogBottomClose">閉じる</button></div>`;const close=()=>m.classList.add('hidden');m.querySelectorAll('.deliveryLogClose,.deliveryLogBottomClose').forEach(btn=>btn.onclick=close);m.onclick=e=>{if(e.target===m)close()};m.onkeydown=e=>{if(e.key==='Escape')close()};m.classList.remove('hidden');m.querySelector('.deliveryLogClose')?.focus();m.querySelectorAll('.deliveryLogRow').forEach(btn=>btn.onclick=async()=>{btn.disabled=true;const label=btn.querySelector('b')?.textContent||'';const result=await api.investigateSend(btn.dataset.requestId).catch(e=>({found:false,error:e.message}));btn.outerHTML=`<div class="deliveryLogDetail"><b>${escapeHTML(label)}</b>${result.error?`<div class="deliveryUnknown">${escapeHTML(result.error)}</div>`:investigationSummary(result,investigationNames(label))}</div>`})}
function ensureDeliveryLogButton(){const top=document.querySelector('.top>div:last-child');if(!top||$('deliveryLogBtn'))return;const btn=document.createElement('button');btn.id='deliveryLogBtn';btn.type='button';btn.className='systemNavButton deliveryLogBtn';btn.textContent='送信ログ確認';btn.onclick=showDeliveryLog;const related=top.querySelector('.systemNav');if(related)related.insertBefore(btn,$('scheduledListTopBtn'));else top.prepend(btn)}
let sendingBusy=false, pendingSchedule=null, scheduledSupport=false;
function scheduleSelection(){
  if($('deliveryMode')?.value!=='scheduled')return null;
  if(!scheduledSupport)throw new Error('予約機能の準備が完了していません');
  const value=$('scheduledAtInput').value;
  if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value))throw new Error('配信日時を指定してください');
  const iso=value+':00+09:00',ms=new Date(iso).getTime();
  if(!Number.isFinite(ms)||ms<Date.now()+60000)throw new Error('配信日時は現在より1分以上先を指定してください');
  if(ms>Date.now()+366*86400000)throw new Error('配信日時は1年以内を指定してください');
  return {iso,label:value.replace('T',' ').replaceAll('-','/')};
}
function syncDeliveryMode(){
  const scheduled=$('deliveryMode').value==='scheduled';
  $('scheduleInputWrap').classList.toggle('hidden',!scheduled);
  $('sendBtn').textContent=scheduled?'配信を予約する':'配信する';
}
async function checkScheduleSupport(){
  try{
    const result=await api.getScheduledDeliveries();
    scheduledSupport=result?.supported===true&&Array.isArray(result.items);
    $('scheduledModeOption').disabled=!scheduledSupport;
    $('scheduleAvailability').textContent=scheduledSupport?'':'予約機能は本番設定の準備中です';
  }catch(e){$('scheduleAvailability').textContent='予約機能を確認できません。予約一覧から再確認できます';}
}
function finishComposer(){
  selected.clear();files=[];activeGrades=new Set(['全生徒']);sortMode='asc';studentListVisible=false;
  $('schoolFilter').value='全校舎';$('nameFilter').value='';$('fileInput').value='';
  $('deliveryMode').value='now';$('scheduledAtInput').value='';syncDeliveryMode();
  renderFiles();renderGradeButtons();renderStudents();updatePreview();
}
function showScheduleResult(res){
  pendingSchedule=null;
  const waiting=res.state==='予約中';
  $('status').textContent=`${waiting?'予約しました':'予約の状態：'+res.state}：${res.scheduledLabel}（日本時間）`;
  let modal=$('sendModal');if(!modal){modal=document.createElement('div');modal.id='sendModal';modal.className='modalOverlay';document.body.appendChild(modal);}
  modal.innerHTML=`<div class="modalBox success"><h2>${waiting?'配信を予約しました':'予約の状態：'+escapeHTML(res.state)}</h2><p class="scheduledTime">${escapeHTML(res.scheduledLabel)}（日本時間）</p>${waiting?'<p>画面を閉じても自動配信されます。</p>':''}<p>予約一覧で確認できます。</p><button id="scheduleResultClose" class="btn primary">OK</button></div>`;
  modal.classList.remove('hidden');$('scheduleResultClose').onclick=()=>modal.classList.add('hidden');finishComposer();
}
async function send(){
  if(sendingBusy)return;
  if(!selected.size){alert('送信先を選択してください');return;}
  let delivery;
  try{delivery=scheduleSelection();}catch(e){alert(e.message);return;}
  if(delivery&&(!$('subjectInput').value.trim()||!$('bodyInput').value.trim())){alert('件名と本文を入力してください');return;}
  sendingBusy=true;$('sendBtn').disabled=true;
  let requestId;
  try{
    renderFiles();
    const recipients=[...selected.values()].map(s=>({...s}));
    const payload={templateId:currentTemplate?.id||'',subject:$('subjectInput').value,body:$('bodyInput').value,studentIds:[...selected.keys()],dateText:jpDateOnly($('dateInput').value),dateValue:$('dateInput').value,weekday:W[new Date($('dateInput').value+'T00:00:00').getDay()],timeText:timeText(),attachments:await buildAttachments()};
    if(isNonarrivalPayload_(payload)){
      if(delivery){alert('未到着連絡は当日の連絡を確認してから送信する必要があるため、今すぐ配信を選択してください。');return;}
      if(!(await showNonarrivalCheck_(recipients)))return;
    }
    if(!(await showConfirm(delivery,payload,recipients)))return;
    requestId=createSendRequestId();
    if(delivery){
      const fingerprint=JSON.stringify({...payload,scheduledAt:delivery.iso});
      if(pendingSchedule?.fingerprint===fingerprint)requestId=pendingSchedule.id;
      pendingSchedule={fingerprint,id:requestId};
      $('status').textContent='予約を保存しています…';
      const result=await api.scheduleMail({...payload,sendRequestId:requestId,scheduledAt:delivery.iso});
      if(!result?.ok||!result.id)throw new Error(result?.message||'予約の保存を確認できませんでした');
      showScheduleResult(result);
    }else{
      rememberSendRequest({id:requestId,names:[...selected.values()].map(s=>s.name).join('、'),createdAt:new Date().toLocaleString('ja-JP')});
      $('status').textContent='送信中です…';showSendProgress();
      const result=await api.sendMail({...payload,sendRequestId:requestId});
      if(!result||result.error)throw new Error(result?.message||'送信結果が確認できませんでした');
      
      // Read the authoritative sent history; never create a lesson from an unsent draft.
      if (/tokkun/.test(payload.templateId) || /特訓/.test(payload.subject)) {
        try {
          const saved=JSON.parse(localStorage.getItem('stepStaffAppAuth')||'null');
          const token=saved?.gradeSessionToken||saved?.systemPortalSessionToken;
          if(token) fetch('https://wisedgcgwaebtkprdhth.supabase.co/functions/v1/step-timetable-runtime-v1',{
            method:'POST',headers:{'Content-Type':'text/plain'},
            body:JSON.stringify({action:'syncTokkun',token,campus:'神領'}),signal:AbortSignal.timeout(60000)
          }).catch(()=>{});
        } catch(ignore) {}
      }
      const errText=result.errors?.length?`（エラー：${result.errors.join(' / ')}）`:'';
      $('status').textContent=`送信完了：${result.sentCount||0}件${errText}`;showSendResult(result);finishComposer();loadHistory();
    }
  }catch(e){
    $('status').textContent=delivery?'予約を確認できませんでした：'+e.message+'。予約一覧を確認してください。同じ内容で再操作した場合は同じ予約IDで確認します。':'エラー：'+e.message;
    if(delivery)alert($('status').textContent);else if(requestId)showSendError(e,requestId);else alert(e.message);
  }finally{sendingBusy=false;$('sendBtn').disabled=false;renderFiles();}
}
async function showScheduledList(){
  let modal=$('scheduledListModal');if(!modal){modal=document.createElement('div');modal.id='scheduledListModal';modal.className='modalOverlay';document.body.appendChild(modal);}
  modal.innerHTML='<section class="modalBox scheduleListBox" role="dialog" aria-modal="true" aria-label="配信予約一覧"><div class="toolbar"><h2>配信予約一覧</h2><button id="closeScheduledList" class="btn">閉じる</button></div><p class="muted">日時は日本時間です。配信前の予約をキャンセルできます。</p><button id="refreshScheduledList" class="btn">一覧を更新</button><div id="scheduledListContent" aria-live="polite">読み込み中…</div></section>';
  modal.classList.remove('hidden');$('closeScheduledList').onclick=()=>modal.classList.add('hidden');$('refreshScheduledList').onclick=showScheduledList;
  try{
    const result=await api.getScheduledDeliveries();
    if(result?.supported!==true||!Array.isArray(result.items))throw new Error('予約機能は本番設定の準備中です');
    scheduledSupport=true;$('scheduledModeOption').disabled=false;$('scheduleAvailability').textContent='';
    const box=$('scheduledListContent');
    box.innerHTML=result.items.map(item=>`<article class="scheduleItem"><span class="scheduleState">${escapeHTML(item.state)}</span><p class="scheduledTime">${escapeHTML(item.scheduledLabel)}</p><p><b>${escapeHTML(item.subject)}</b></p><p>送信先：${escapeHTML(item.names)}</p>${item.result?.sentCount!==undefined?`<p>送信成功：${Number(item.result.sentCount)}件</p>`:''}${item.result?.errors?.length?`<p class="warn">${escapeHTML(item.result.errors.join(' / '))}</p>`:''}<div class="scheduleActions"><button type="button" class="btn small" data-detail-id="${escapeHTML(item.id)}">予約内容を見る</button>${item.state==='予約中'?`<button type="button" class="btn small danger" data-cancel-id="${escapeHTML(item.id)}">予約をキャンセル</button>`:''}${['要確認','エラーあり','配信中'].includes(item.state)?`<button class="btn small" data-investigate-id="${escapeHTML(item.id)}">送信ログを確認</button>`:''}</div><div class="scheduleDetail"></div></article>`).join('')||'<p class="muted">予約はありません。</p>';
    box.querySelectorAll('[data-cancel-id]').forEach(btn=>btn.onclick=async()=>{
      if(!confirm('この配信予約をキャンセルしますか？'))return;
      btn.disabled=true;try{await api.cancelScheduledDelivery(btn.dataset.cancelId);await showScheduledList();}catch(e){alert(e.message);btn.disabled=false;}
    });
    box.querySelectorAll('[data-detail-id]').forEach(btn=>btn.onclick=async()=>{
      btn.disabled=true;const detail=btn.closest('.scheduleItem').querySelector('.scheduleDetail');
      try{const item=await api.getScheduledDeliveryDetail(btn.dataset.detailId);detail.innerHTML=`<p>案内日：${escapeHTML(item.dateValue)}　時間帯：${escapeHTML(item.timeText)}</p><pre>${escapeHTML(item.body)}</pre><p>添付：${escapeHTML(item.attachments.join('、')||'なし')}</p><p class="muted">{{生徒名}}などは、各生徒の情報に置き換えて配信します。</p>`;}catch(e){detail.textContent=e.message;}finally{btn.disabled=false;}
    });
    box.querySelectorAll('[data-investigate-id]').forEach(btn=>btn.onclick=async()=>{
      btn.disabled=true;const detail=btn.closest('.scheduleItem').querySelector('.scheduleDetail');
      try{detail.innerHTML=investigationSummary(await api.investigateSend(btn.dataset.investigateId));}catch(e){detail.textContent=e.message;}finally{btn.disabled=false;}
    });
  }catch(e){$('scheduledListContent').textContent=e.message;}
}
document.addEventListener('DOMContentLoaded',()=>{
  $('deliveryMode').onchange=syncDeliveryMode;$('scheduledListBtn').onclick=showScheduledList;$('scheduledListTopBtn').onclick=showScheduledList;checkScheduleSupport();
});
function addFiles(incoming){
  if(sendingBusy)return;
  files=[...files,...incoming];
  renderFiles();
}
function removeFile(index){
  if(sendingBusy||!Number.isInteger(index)||index<0||index>=files.length)return;
  files.splice(index,1);
  renderFiles();
}
function renderFiles(){
  // The array is the single source of truth for display and the actual send payload.
  const input=$('fileInput');
  input.value='';
  input.disabled=sendingBusy;
  const list=$('fileList');
  list.textContent='';
  const count=document.createElement('div');
  count.className='attachmentCount';
  count.textContent=files.length?`添付ファイル：${files.length}件`:'添付ファイルなし';
  list.appendChild(count);
  files.forEach((file,index)=>{
    const row=document.createElement('div');
    row.className='attachmentRow';
    const name=document.createElement('span');
    name.className='attachmentName';
    name.textContent='📎 '+file.name;
    const remove=document.createElement('button');
    remove.type='button';
    remove.className='btn small danger attachmentRemove';
    remove.textContent='× 削除';
    remove.setAttribute('aria-label',`${index+1}件目の添付ファイル「${file.name}」を削除`);
    remove.disabled=sendingBusy;
    remove.onclick=()=>removeFile(index);
    row.appendChild(name);
    row.appendChild(remove);
    list.appendChild(row);
  });
}
async function loadHistory(){
  const loadSeq=++historyLoadSeq;
  const archived = historyMode==='archive' ? '1' : '';
  const historyList=$('historyList');
  historyList.innerHTML='<div class="muted">直近10件の送信履歴を更新中…</div>';
  let data;
  try{
    data=await api.getHistory({from:$('historyFrom').value,to:$('historyTo').value,q:$('historySearch').value,archived,limit:10});
    data=(data||[]).slice(0,10);
  }catch(e){
    if(loadSeq===historyLoadSeq) historyList.innerHTML=`<div class="message">送信履歴の取得に失敗しました：${escapeHTML(e.message||e)}</div>`;
    return;
  }
  if(loadSeq!==historyLoadSeq) return;
  const emptyMsg = historyMode==='archive' ? 'アーカイブはありません。' : '履歴がありません。';
  historyList.innerHTML=data.map(h=>{
    const actions = historyMode==='archive'
      ? `<div class="historyActions"><button class="btn small primary" onclick="restoreHistory('${h.id}')">復元</button><button class="btn small danger" onclick="deleteHistoryPermanent('${h.id}')">完全削除</button></div>`
      : `<button class="xbtn" title="アーカイブ" onclick="archiveHistory('${h.id}')">×</button>`;
    const label = historyMode==='archive' ? '<span class="archiveBadge">アーカイブ</span>' : '';
    return `<div class="historyItem">${actions}${label}<div class="historyMeta">送信日：${h.sentDateLabel}</div><div class="historyTitle">${h.titleLine}</div><div class="historyMeta">送信先：${h.targetLine}</div><details class="details"><summary>本文・詳細を表示</summary><pre>${h.body||''}</pre></details></div>`
  }).join('')||`<div class="muted">${emptyMsg}</div>`
}
function showNormalHistoryControls(){historyMode='normal';$('showArchiveBtn').classList.remove('hidden');$('showNormalHistoryBtn').classList.add('hidden')}
function resetHistoryFilters(){ $('historySearch').value=''; $('historyFrom').value=''; $('historyTo').value=''; showNormalHistoryControls(); }
async function archiveHistory(id){if(!confirm('この履歴を画面から非表示（アーカイブ）にしますか？'))return; await api.archiveHistory(id); loadHistory()}
async function restoreHistory(id){await api.restoreHistory(id); loadHistory()}
async function deleteHistoryPermanent(id){if(!confirm('この履歴を完全削除します。元に戻せません。よろしいですか？'))return; await api.deleteHistoryPermanent(id); loadHistory()}
function rememberAbsenceSnapshot_(snapshot){
  // 端末保存は補助機能。容量不足や保存制限があっても、取得した最新データの表示は止めない。
  try{
    localStorage.setItem('step_absences_v314',JSON.stringify(snapshot));
  }catch(e){
    console.warn('欠席連絡の端末保存に失敗しました（最新一覧の表示は継続）',e);
  }
}
function absenceUpdatedLabel_(snapshot){
  const raw=snapshot?.updatedAt||'';
  if(!raw)return '';
  const normalized=String(raw).replace(' ','T');
  const d=new Date(normalized);
  if(Number.isNaN(d.getTime()))return String(raw);
  return d.toLocaleString('ja-JP',{timeZone:'Asia/Tokyo',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'});
}
function normalizeAbsenceSnapshot_(value){
  if(Array.isArray(value))return {items:value,updatedAt:''};
  if(value && Array.isArray(value.items))return {items:value.items,updatedAt:value.updatedAt||''};
  throw new Error('欠席連絡データの形式が正しくありません。');
}
let lineAIReviewStatus_=null;
async function reviewNewLineMessages_(){
 if(!hasLineAuth_())return {ok:false,code:'LOGIN_REQUIRED'};
 try{
  let checked=0,transferred=0,result;
  for(let batch=0;batch<3;batch++){
   const r=await fetch('https://jbiolkvegexkqjcwtyye.supabase.co/functions/v1/step-line-attendance-v1?action=reviewNew',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(lineAuthPayload_()),signal:AbortSignal.timeout(110000),cache:'no-store'});
   result=await r.json();if(r.status===401){lineAuthRejected_();return result;}checked+=Number(result.checked||0);transferred+=Number(result.transferred||0);
   if(result.code!=='AI_PENDING'||!result.checked)break;
  }
  return {...result,checked,transferred};
 }catch(e){return {ok:false,code:'AI_RETRY'};}
}
function aiStatusText_(r){
 if(!r)return '';
 if(r.ok)return r.checked?'LINE新着 '+r.checked+'件確認済（転記対象 '+(r.transferred||0)+'通）':'LINE新着なし・確認済';
 if(r.code==='AI_NOT_CONFIGURED')return 'LINE AI未接続（従来の候補検出を継続）';
 if(r.code==='LOGIN_REQUIRED')return 'LINE AI確認：Google認証待ち';
 return 'LINE AI未確認'+(Number.isFinite(r.pending)?' '+r.pending+'件':'')+'・次回再確認';
}
async function requestAbsenceData_(refreshSource=false){
  if(refreshSource){
    if(absenceRefreshPromise)return absenceRefreshPromise;
    const readInFlight=absenceReadPromise;
    absenceRefreshPromise=Promise.resolve(readInFlight)
      .catch(()=>{})
      .then(async()=>{
        const status=$('absenceAutoStatus');if(status)status.textContent='LINE新着を確認中…';
        lineAIReviewStatus_=await reviewNewLineMessages_();
        const snapshot=await api.refreshAbsences();
        return {...snapshot,lineAIReview:lineAIReviewStatus_};
      })
      .finally(()=>{absenceRefreshPromise=null});
    return absenceRefreshPromise;
  }
  if(absenceRefreshPromise)return absenceRefreshPromise;
  if(absenceReadPromise)return absenceReadPromise;
  absenceReadPromise=api.getAbsenceSnapshot().finally(()=>{absenceReadPromise=null});
  return absenceReadPromise;
}
function absenceReceivedAtMs_(item){
  const raw=String(item?.receivedLabel||'').replace(/着$/,'').trim();
  const matched=raw.match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if(!matched)return 0;
  const [,year,month,day,hour,minute,second='0']=matched;
  return Date.UTC(Number(year),Number(month)-1,Number(day),Number(hour)-9,Number(minute),Number(second));
}
function sortAbsencesForDisplay_(items){
  return [...items].sort((a,b)=>{
    const aToday=Boolean(a?.isToday), bToday=Boolean(b?.isToday);
    if(aToday!==bToday)return aToday?-1:1;
    if(aToday&&bToday){
      const byTimestamp=absenceReceivedAtMs_(b)-absenceReceivedAtMs_(a);
      if(byTimestamp)return byTimestamp;
      return Number(b?.row||0)-Number(a?.row||0);
    }
    return 0;
  });
}
function renderAbsences(snapshot,options={}){
  const normalized=normalizeAbsenceSnapshot_(snapshot);
  const nearestDateFirst=sortAbsencesForDisplay_(normalized.items);
  const emptyText=options.confirmed?'本日以降の欠席遅刻連絡はありません。':'最新データを確認しています…';
  $('absenceList').innerHTML=nearestDateFirst.map(a=>{
    const line=isLineAbsence_(a), ote=isOtemachiLine_(a);
    const date=`<b>${escapeHTML(a.dateLabel)}</b>${a.receivedLabel?` <span class="receivedTime">${escapeHTML(a.receivedLabel)}</span>`:''}`;
    if(line)return `<details class="absenceItem lineAbsenceItem ${a.isToday?'today':''}" ${lineOriginalAttrs_(a)}><summary aria-label="${escapeHTML((unknownLine_(a)?'要確認':a.name)+' '+absenceKindShort_(a)+' LINE連絡の詳細')}"><span class="lineAbsenceTop">${date}${lineMark_(a)}</span><span class="lineAbsenceBottom">${unknownLine_(a)?`<b class="lineUnknownLabel">要確認</b>${linePreview_()}`:`<span class="lineAbsencePerson">${escapeHTML(a.school)}　<b>${escapeHTML(a.name)}</b></span>`}${unknownLine_(a)?'':`<span class="lineAbsenceKind">${escapeHTML(absenceKindShort_(a))}</span>`}<span class="lineAbsenceExpand" aria-hidden="true">▾</span></span></summary><div class="lineAbsenceDetails">${lineOriginalPanel_()}</div></details>`;
    return `<div class="absenceItem ${a.isToday?'today':''}">${date}<div>${escapeHTML(a.school)}　${escapeHTML(a.name)}</div><div>${escapeHTML(a.kind)}　${escapeHTML(a.reason||'')}</div><div class="muted">${escapeHTML(a.other||'')}</div></div>`;
  }).join('')||`<div class="muted">${emptyText}</div>`;
  if(options.confirmed)previewUnknownLines_($('absenceList'));
  const status=$('absenceAutoStatus');
  if(status){
    const updated=absenceUpdatedLabel_(normalized);
    status.textContent=options.local?'保存データを表示中（最新確認中）…':(updated?`データ更新：${updated}`:'最新データを確認しました')+(lineAIReviewStatus_?'　'+aiStatusText_(lineAIReviewStatus_):'');
  }
}
async function loadAbsences(options={}){
  let hasLocal=false;
  if(!options.skipLocal){
    const cached=localStorage.getItem('step_absences_v314');
    if(cached){
      try{
        const local=normalizeAbsenceSnapshot_(JSON.parse(cached));
        renderAbsences(local,{local:true,confirmed:false});
        hasLocal=true;
      }catch(e){}
    }
  }
  if(!options.skipLocal && !hasLocal){
    if($('absenceAutoStatus'))$('absenceAutoStatus').textContent='最新データを確認中…';
    if($('absenceList'))$('absenceList').innerHTML='<div class="muted">最新データを確認しています…</div>';
  }
  try{
    const result=await requestAbsenceData_(Boolean(options.refreshSource));
    const snapshot=normalizeAbsenceSnapshot_(result);
    renderAbsences(snapshot,{confirmed:true});
    rememberAbsenceSnapshot_(snapshot);
    return snapshot;
  }catch(e){
    const status=$('absenceAutoStatus');
    if(status)status.textContent=(options.skipLocal||hasLocal)?'表示中の一覧を更新できませんでした':'自動更新に失敗しました';
    throw e;
  }
}
window.archiveHistory=archiveHistory;window.restoreHistory=restoreHistory;window.deleteHistoryPermanent=deleteHistoryPermanent;
document.addEventListener('DOMContentLoaded',()=>{load().catch(e=>alert(e.message)); $('dateDisplay').onclick=openNativeDate; $('dateInput').onchange=()=>{syncDate();updatePreview()}; ['timeSelect','customTime','subjectInput'].forEach(id=>$(id).oninput=updatePreview); $('templateSelect').onchange=()=>applyTemplate(); ['schoolFilter','nameFilter'].forEach(id=>$(id).oninput=showFilteredStudents); $('toggleStudentListBtn').onclick=toggleStudentList;  const refreshStudentsNow=async()=>{if(!confirm('生徒マスタから最新情報を取り込みますか？'))return; $('listCount').textContent='生徒情報を更新中…'; try{const r=await api.refreshStudents(); students=await api.getStudents(); localStorage.setItem('step_students_v314_roman', JSON.stringify(students)); selected.clear(); renderStudents(); alert('生徒情報を更新しました：'+(r.count||students.length)+'人');}catch(e){alert('更新エラー：'+e.message)}}; if($('refreshStudentsBtn')) $('refreshStudentsBtn').onclick=refreshStudentsNow; if($('refreshStudentsTopBtn')) $('refreshStudentsTopBtn').onclick=refreshStudentsNow; $('selectVisibleBtn').onclick=()=>{filtered().forEach(s=>selected.set(s.id,s));renderStudents()}; $('clearVisibleBtn').onclick=()=>{filtered().forEach(s=>selected.delete(s.id));renderStudents()}; $('invertVisibleBtn').onclick=()=>{filtered().forEach(s=>selected.has(s.id)?selected.delete(s.id):selected.set(s.id,s));renderStudents()}; $('clearAllSelectedBtn').onclick=()=>{selected.clear();renderStudents();updatePreview()}; if($('decideSelectionBtn')) $('decideSelectionBtn').onclick=decideSelection; $('clearGradeBtn').onclick=()=>{activeGrades.clear();studentListVisible=false;renderGradeButtons();renderStudents()}; $('sortAscBtn').onclick=()=>{sortMode='asc';renderStudents()}; $('sortDescBtn').onclick=()=>{sortMode='desc';renderStudents()}; $('toggleBodyBtn').onclick=editBodyInput; $('saveBodyBtn').onclick=completeBodyInput; $('foldCompleteBtn').onclick=toggleCompleteFold; $('sendBtn').onclick=send; $('fileInput').onchange=e=>addFiles(e.target.files); renderFiles(); const dz=$('dropZone'); dz.ondragover=e=>{e.preventDefault();dz.classList.add('drag')}; dz.ondragleave=()=>dz.classList.remove('drag'); dz.ondrop=e=>{e.preventDefault();dz.classList.remove('drag');addFiles(e.dataTransfer.files)}; $('absenceTab').onclick=()=>{$('absencePanel').classList.remove('hidden');$('historyPanel').classList.add('hidden');$('absenceTab').classList.add('active');$('historyTab').classList.remove('active')}; $('historyTab').onclick=()=>{$('historyPanel').classList.remove('hidden');$('absencePanel').classList.add('hidden');$('historyTab').classList.add('active');$('absenceTab').classList.remove('active');resetHistoryFilters();loadHistory()}; $('reloadHistory').onclick=()=>{showNormalHistoryControls();loadHistory()}; const clearHistBtn=$('clearHistorySearchBtn'); if(clearHistBtn) clearHistBtn.onclick=()=>{resetHistoryFilters();loadHistory()}; if($('refreshHistoryBtn')) $('refreshHistoryBtn').onclick=()=>loadHistory(); if($('showArchiveBtn')) $('showArchiveBtn').onclick=()=>{historyMode='archive';$('showArchiveBtn').classList.add('hidden');$('showNormalHistoryBtn').classList.remove('hidden');loadHistory()}; if($('showNormalHistoryBtn')) $('showNormalHistoryBtn').onclick=()=>{showNormalHistoryControls();loadHistory()}; const refreshAbsenceBtn=$('refreshAbsenceCacheBtn'); if(refreshAbsenceBtn) refreshAbsenceBtn.onclick=()=>{
    if(absenceRefreshPromise)return;
    const status=$('absenceAutoStatus');

    // 端末に保存した一覧をその場で再表示し、ボタン操作は待たせない。
    const cached=localStorage.getItem('step_absences_v314');
    if(cached){
      try{renderAbsences(JSON.parse(cached),{local:true,confirmed:false});}catch(e){}
    }
    if(status)status.textContent='現在の表示を更新しました（元データ確認中）…';
    refreshAbsenceBtn.disabled=true;
    setTimeout(()=>{
      refreshAbsenceBtn.disabled=false;
    },700);

    // 時間のかかる元シート全件確認は完全に裏側で行い、完了時に表示を差し替える。
    requestAbsenceData_(true).then(result=>{
      const snapshot=normalizeAbsenceSnapshot_(result);
      renderAbsences(snapshot,{confirmed:true});
      rememberAbsenceSnapshot_(snapshot);
    }).catch(e=>{
      if(status)status.textContent='保存データを表示中（元データ確認は失敗）';
      console.warn('欠席連絡の元データ確認に失敗しました',e);
    });
  };

  const refreshInterval=5*60*1000;
  let nextRefreshAt=Date.now()+refreshInterval;
  const refreshAbsencesIfDue=()=>{
    const now=Date.now();
    clearTimeout(refreshTimer);
    if(now<nextRefreshAt){
      refreshTimer=setTimeout(refreshAbsencesIfDue,nextRefreshAt-now);
      return;
    }
    nextRefreshAt=now+refreshInterval;
    refreshTimer=setTimeout(refreshAbsencesIfDue,refreshInterval);
    // 元シートを確認し、通信中も欠席連絡の一覧を表示したままにする。
    loadAbsences({skipLocal:true,refreshSource:true}).catch(()=>{});
  };
  let refreshTimer=setTimeout(refreshAbsencesIfDue,refreshInterval);
  let previousLineAuth=lineAuthKey_();
  function syncLineStaffLogin_(){
    const token=lineAuthKey_();
    if(token===previousLineAuth)return false;
    previousLineAuth=token;
    // Discard displayed private originals when the shared staff login changes.
    document.querySelectorAll('details[data-line-original]').forEach(d=>{lineOriginalRequests_.delete(d);d.querySelector('.lineOriginalPanel')?.replaceChildren();d.open=false;const sender=d.querySelector('.lineSenderName'),preview=d.querySelector('.linePreviewText');if(sender)sender.textContent='登録名確認中…';if(preview)preview.textContent='原文確認中…';});
    previewUnknownLines_(document);
    if(hasLineAuth_())loadAbsences({skipLocal:true,refreshSource:true}).catch(()=>{});
    return true;
  }
  window.addEventListener('storage',event=>{if(event.key==='stepStaffAppAuth'||event.key===LINE_GOOGLE_SESSION_KEY||event.key===null){if(event.key===LINE_GOOGLE_SESSION_KEY||event.key===null){googleAuthMemory_=null;if(googleSession_())googleAuthStatus_('Google認証済み',false,true);else googleAuthStatus_('Google認証待ち',true,false);}syncLineStaffLogin_();}});
  window.addEventListener('stepLineAuthChanged',syncLineStaffLogin_);
  $('lineGoogleLogout')?.addEventListener('click',logoutLineGoogle_);
  initLineGoogleAuth_().catch(()=>{});
  document.addEventListener('visibilitychange',()=>{
    if(!document.hidden){if(!hasLineAuth_())setupGoogleIdentity_();if(!syncLineStaffLogin_())refreshAbsencesIfDue();}
  });
});

// Keep the update timestamp, LINE AI status and both source links on one line.
document.addEventListener('DOMContentLoaded',()=>{
 const status=document.getElementById('absenceAutoStatus'),row=status?.closest('.absenceStatusRow');if(!row)return;
 let frame=0,lastWidth=-1,lastText='';
 const fit=(force=false)=>{
  const width=row.clientWidth,content=status.textContent||'';if(!width)return;
  if(!force&&width===lastWidth&&content===lastText)return;
  lastWidth=width;lastText=content;status.title=content;
  for(let px=11.5;px>=8;px-=.5){
   row.style.setProperty('--absence-strip-font',px+'px');
   if(status.scrollWidth<=status.clientWidth+1&&row.scrollWidth<=row.clientWidth+1)break;
  }
 };
 const schedule=()=>{if(frame)return;frame=requestAnimationFrame(()=>{frame=0;fit();});};
 if(typeof ResizeObserver!=='undefined')new ResizeObserver(schedule).observe(row);
 else window.addEventListener('resize',schedule);
 new MutationObserver(schedule).observe(status,{subtree:true,childList:true,characterData:true});
 document.fonts?.ready.then(()=>fit(true)).catch(()=>{});
 fit(true);
});
