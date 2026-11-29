const STEP_NONARRIVAL_AUTH_URL = 'https://script.google.com/macros/s/AKfycbypkUc0MqZ07E7pZRglNPeRM56WbCcuWaLpRzi9bVFcPklHDxaaLC7GfzG6ozTGCbEX/exec';
const STEP_NONARRIVAL_AUDIT = 'ChatGPT未到着送信監査';
const STEP_NONARRIVAL_COLUMNS = ['照合ID','開始日時','スタッフ','校舎','授業開始','プレビューID','状態','結果','完了日時'];

function nonarrivalHash_(value){
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, value, Utilities.Charset.UTF_8)
    .map(byte=>('0'+((byte+256)%256).toString(16)).slice(-2)).join('');
}

function nonarrivalSchool_(value){
  const school=String(value||'').normalize('NFKC').trim();
  if(school==='神領')return '神領校';
  if(school==='大手'||school==='大手町')return '大手町校';
  return school;
}

function requireNonarrivalStaff_(key, props, oauthSession){
  if(props.getProperty('STEP_NONARRIVAL_ENABLED')!=='true' ||
     typeof key!=='string' || !/^[a-f0-9]{64}$/.test(key))return null;
  const raw=props.getProperty('STEP_NONARRIVAL_KEY_'+nonarrivalHash_(key));
  if(!raw)return null;
  const account=JSON.parse(raw);
  const session=account.allowOauthSession===true?oauthSession:account.sessionToken;
  if(typeof session!=='string'||!session||session.length>1024||!account.loginId||!Array.isArray(account.schools)||!account.schools.length)return null;
  const response=UrlFetchApp.fetch(STEP_NONARRIVAL_AUTH_URL,{
    method:'post', contentType:'text/plain;charset=utf-8', muteHttpExceptions:true,
    payload:JSON.stringify({action:'verifySystemPortal',systemPortalSessionToken:session})
  });
  if(response.getResponseCode()!==200)return null;
  const staff=JSON.parse(response.getContentText());
  if(staff.success!==true||String(staff.loginId||staff.code||'').trim()!==account.loginId||
     !['2','3','4'].includes(String(staff.permissionLevel||'').trim()))return null;
  return {loginId:account.loginId,schools:account.schools.map(nonarrivalSchool_)};
}

function nonarrivalError_(code,message){
  return {ok:false,code,message};
}

function nonarrivalName_(value){
  return String(value||'').normalize('NFKC').replace(/\s/g,'');
}

function nonarrivalProvider_(){
  const props=PropertiesService.getScriptProperties();
  const postmarkConfigured=props.getProperty('POSTMARK_MC_PRODUCTION_ENABLED')==='true';
  const postmarkInstalled=typeof sendStepMailViaPostmarkBridge_==='function' && typeof mcPostmarkEligible_==='function';
  if(postmarkConfigured&&postmarkInstalled)return 'POSTMARK';
  if(postmarkConfigured||postmarkInstalled)throw new Error('Unverified Postmark routing');
  return getStepMailProvider_();
}

function nonarrivalDraft_(input, staff){
  if(!input||typeof input.startsAt!=='string'||typeof input.school!=='string'||typeof input.name!=='string'||
     input.school.length>80||input.name.length>80||!nonarrivalName_(input.name)){
    return nonarrivalError_('INVALID_INPUT','校舎と生徒のフルネームを指定してください。');
  }
  const school=nonarrivalSchool_(input.school);
  if(!school||!staff.schools.includes(school))return nonarrivalError_('FORBIDDEN','この校舎の配信権限がありません。');
  let startsAt;
  try{ startsAt=parseScheduleDate_(input.startsAt); }
  catch(ignore){return nonarrivalError_('INVALID_START','授業開始日時を日本時間で指定してください。');}
  const today=Utilities.formatDate(new Date(),'Asia/Tokyo','yyyy-MM-dd');
  if(input.startsAt.slice(0,10)!==today||startsAt.getTime()>Date.now()){
    return nonarrivalError_('INVALID_START','本日の開始済みの授業を指定してください。');
  }
  const settings=getSettings_();
  const sheet=SpreadsheetApp.openById(settings['生徒マスタID']||DEFAULT_MASTER_ID).getSheetByName(MASTER_SHEET_NAME);
  const [header,...rows]=sheet.getDataRange().getValues();
  const schoolCol=header.indexOf('校舎'), parentCol=header.indexOf('メールアドレス（保護者）');
  if(schoolCol<0||parentCol<0)throw new Error('Invalid master schema');
  const matches=rows.filter(row=>row[0]&&String(row[1]).trim()==='1'&&
    nonarrivalSchool_(row[schoolCol])===school&&nonarrivalName_(row[4])===nonarrivalName_(input.name));
  if(matches.length!==1)return nonarrivalError_(matches.length?'AMBIGUOUS':'NO_MATCH',
    matches.length?'同姓同名の在籍生徒がいます。校舎と氏名を確認し、区別できない場合は通常の配信画面で対象を確認してください。':
      '一致する在籍生徒が見つかりません。校舎と氏名を確認してください。');
  const row=matches[0], studentId=String(row[0]).trim(), name=String(row[4]).trim();
  if(rows.filter(candidate=>String(candidate[0]).trim()===studentId).length!==1){
    return nonarrivalError_('AMBIGUOUS','生徒番号の重複があります。生徒マスタを確認してください。');
  }
  const enabled=getMailEnabledMap_()[studentId]||[true,true,true,true];
  const recipients=[...new Set([row[parentCol],row[52],row[53],row[54]]
    .map(value=>String(value||'').trim()).filter((value,index)=>value&&enabled[index]!==false))].sort();
  if(!recipients.length)return nonarrivalError_('NO_RECIPIENT','配信が有効なメールアドレスがありません。');
  if(recipients.some(value=>!/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(value)||/[,;]/.test(value))){
    return nonarrivalError_('INVALID_RECIPIENT','メール設定に確認が必要なアドレスがあります。');
  }
  const subject='まだお見えになっておりません';
  const body=name+'さん\n\nお世話になります。\n本日 '+input.startsAt.slice(11,16)+' 開始の授業に、まだお見えになっておりません。\nご確認のほどよろしくお願いいたします。\n行き違いの場合はご容赦ください。\n\nご欠席・遅刻のご連絡：https://x.gd/WfTJM\n\n個別指導ステップ';
  const provider=nonarrivalProvider_();
  const draft={studentId,name,school,startsAt:input.startsAt,subject,body,recipients,provider,
    sender:String(settings['送信者名']||'個別指導STEP'),
    replyTo:provider!==STEP_MAIL_PROVIDER_MAILAPP?String(settings['返信先メール']||'').trim():''};
  return {ok:true,draft};
}

function chatgptNonarrival_(data){
  try{
    const props=PropertiesService.getScriptProperties();
    const staff=requireNonarrivalStaff_(data.apiKey,props,data.staffSessionToken);
    if(!staff)return nonarrivalError_('UNAUTHORIZED','STEPスタッフ認証を確認してください。');
    const cache=CacheService.getScriptCache();
    if(data.operation==='preview'){
      if(!props.getProperty('STEP_NONARRIVAL_AUDIT_SS_ID'))throw new Error('Missing audit storage');
      const result=nonarrivalDraft_(data,staff);
      if(!result.ok)return result;
      const d=result.draft;
      const previewId=Utilities.getUuid();
      const keyHash=nonarrivalHash_(data.apiKey);
      cache.put('nonarrival:'+previewId,JSON.stringify({
        loginId:staff.loginId,keyHash,hash:nonarrivalHash_(JSON.stringify(d)),
        input:{school:d.school,name:d.name,startsAt:d.startsAt}
      }),300);
      return {ok:true,previewId,expiresInSeconds:300,school:d.school,name:d.name,
        startsAt:d.startsAt,subject:d.subject,body:d.body,provider:d.provider,sender:d.sender,
        recipients:d.recipients.map(address=>address.replace(/^(.).*@/,'$1***@'))};
    }
    if(data.operation!=='send'||data.confirmed!==true||typeof data.previewId!=='string'||
       !/^[a-f0-9-]{36}$/.test(data.previewId)){
      return nonarrivalError_('CONFIRMATION_REQUIRED','プレビューを確認し、明示的に送信を承認してください。');
    }
    return sendNonarrivalPreview_(data,staff,props,cache);
  }catch(error){
    return nonarrivalError_('SERVICE_ERROR','認証・設定・保存先の確認が必要です。送信の結果が不明な場合は監査ログを確認してください。');
  }
}

function sendNonarrivalPreview_(data,staff,props,cache){
  const lock=LockService.getScriptLock();
  lock.waitLock(10000);
  let audit,rowNumber,draft,requestId;
  try{
    const auditId=props.getProperty('STEP_NONARRIVAL_AUDIT_SS_ID');
    if(!auditId||auditId===getStepSpreadsheet_().getId())throw new Error('Private audit storage required');
    const ss=SpreadsheetApp.openById(auditId);
    audit=ss.getSheetByName(STEP_NONARRIVAL_AUDIT)||ss.insertSheet(STEP_NONARRIVAL_AUDIT);
    if(!audit.getLastRow())audit.appendRow(STEP_NONARRIVAL_COLUMNS);
    const [headers,...rows]=audit.getDataRange().getValues();
    if(headers.join('|')!==STEP_NONARRIVAL_COLUMNS.join('|'))throw new Error('Invalid audit schema');
    const previous=rows.find(row=>row[5]===data.previewId);
    if(previous){
      if(String(previous[2])!==('staff:'+staff.loginId)||!staff.schools.includes(String(previous[3]).slice(7))){
        return nonarrivalError_('FORBIDDEN','このプレビューを送信する権限がありません。');
      }
      return previous[7]?JSON.parse(previous[7]):nonarrivalError_('CHECK_AUDIT','送信処理中、または結果の確認が必要です。照合ID：'+previous[0]);
    }
    const raw=cache.get('nonarrival:'+data.previewId);
    if(!raw)return nonarrivalError_('PREVIEW_EXPIRED','プレビューの有効期限が切れました。もう一度確認してください。');
    const preview=JSON.parse(raw);
    if(preview.loginId!==staff.loginId||preview.keyHash!==nonarrivalHash_(data.apiKey)){
      return nonarrivalError_('FORBIDDEN','このプレビューを送信する権限がありません。');
    }
    const result=nonarrivalDraft_(preview.input,staff);
    if(!result.ok)return result;
    draft=result.draft;
    if(nonarrivalHash_(JSON.stringify(draft))!==preview.hash){
      return nonarrivalError_('PREVIEW_CHANGED','宛先または配信内容が変更されました。プレビューを取り直してください。');
    }
    requestId='step-'+nonarrivalHash_(JSON.stringify([draft.studentId,draft.startsAt]));
    if(rows.some(row=>row[0]===requestId)){
      return nonarrivalError_('ALREADY_PROCESSED','同じ生徒・授業の送信処理が記録されています。照合ID：'+requestId);
    }
    rowNumber=audit.getLastRow()+1;
    audit.appendRow([requestId,new Date(),'staff:'+staff.loginId,'school:'+draft.school,
      draft.startsAt,data.previewId,'処理中','','']);
    SpreadsheetApp.flush();
  }finally{
    lock.releaseLock();
  }
  let accepted=0;
  const failures=[];
  draft.recipients.forEach((address,index)=>{
    try{
      if(nonarrivalProvider_()!==draft.provider){
        failures.push({recipient:index+1,reason:'プレビュー後に配信経路が変わりました。'});
        return;
      }
      const delivery=sendStepMail_(address,draft.subject,draft.body,{name:draft.sender},[],{
        studentId:draft.studentId,studentName:draft.name,school:draft.school,templateId:'mada',sendRequestId:requestId
      });
      if(delivery.accepted)accepted++;
      else failures.push({recipient:index+1,reason:'配信サービスが受付を拒否しました。',httpStatus:delivery.httpStatus||null});
    }catch(ignore){
      failures.push({recipient:index+1,reason:'配信サービスの応答を確認できませんでした。'});
    }
  });
  const status=failures.length?(accepted?'PARTIAL':'FAILED_OR_UNKNOWN'):'ACCEPTED';
  const result={ok:!failures.length,status,requestId,accepted,failures};
  audit.getRange(rowNumber,7,1,3).setValues([[status,JSON.stringify(result),new Date()]]);
  SpreadsheetApp.flush();
  return result;
}
