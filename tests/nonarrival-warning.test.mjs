import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
const source=fs.readFileSync(new URL('../app.js',import.meta.url),'utf8');
function setup(snapshot){
 const elements=new Map();const context={window:{},console,Date,Intl,setInterval(){},setTimeout,clearTimeout,localStorage:{setItem(){}},document:{addEventListener(){},getElementById(id){if(!elements.has(id))elements.set(id,{textContent:'',innerHTML:''});return elements.get(id);}},api:{refreshAbsences:async()=>snapshot}};
 vm.createContext(context);vm.runInContext(source,context);return context;
}
test('未到着のみ対象、件名変更でも mada は対象',()=>{
 const c=setup();assert.equal(c.isNonarrivalPayload_({templateId:'mada',subject:'別件名'}),true);
 assert.equal(c.isNonarrivalPayload_({templateId:'free',subject:'まだお見えになっておりません。'}),true);
 assert.equal(c.isNonarrivalPayload_({templateId:'tokkun',subject:'特訓部屋のお知らせ'}),false);
});
test('日本時間の日付、別時間帯、前日受付、複数生徒、表記ゆれを照合',()=>{
 const c=setup();const now=new Date('2027-01-01T16:00:00Z');
 const students=[{name:'山田 太郎',kana:'ヤマダタロウ'},{name:'高橋 花子'}];
 const rows=[{name:'やまだたろう',dateLabel:'2027/01/02',kind:'遅刻',time:'13時',receivedLabel:'2027/01/01 13:00着'},{name:'髙橋花子',dateLabel:'2027/01/02',kind:'早退'},{name:'山田太郎',dateLabel:'2027/01/01',isToday:true},{name:'別人',dateLabel:'2027/01/02'}];
 assert.equal(c.findTodayAbsenceWarnings_(rows,students,now).length,2);
});
test('失敗・ロック競合・古い応答を確認済みにしない',async()=>{
 for(const s of [undefined,{ok:true,skipped:true,items:[]},{ok:false,items:[]},{ok:true}])assert.equal((await setup(s).checkNonarrivalContacts_([])).formChecked,false);
 assert.equal((await setup({ok:true,items:[]}).checkNonarrivalContacts_([])).formChecked,true);
 const c=setup();c.api.refreshAbsences=async()=>{throw Error('offline')};assert.equal((await c.checkNonarrivalContacts_([])).formChecked,false);
});
test('警告は最終確認より前、確認とキャンセルを分離し、正常時は表示しない',()=>{
 assert.match(source,/if\(!\(await showNonarrivalCheck_\(recipients\)\)\)return;[\s\S]*if\(!\(await showConfirm\(delivery,payload,recipients\)\)\)return/);
 assert.match(source,/送信キャンセルをして確認する/);
 assert.match(source,/確認できているので、送信画面にすすむ/);
 assert.match(source,/if\(result\.formChecked&&!result\.matches\.length\)return true/);
 assert.match(source,/cancel\.onclick=\(\)=>finish\(false\);next\.onclick=\(\)=>finish\(true\)/);
});

test('連絡がないときに事前画面を生成しない',async()=>{assert.equal(await setup({ok:true,items:[]}).showNonarrivalCheck_([{name:'架空太郎'}]),true)});
test('LINE氏名不明の候補は同一校舎または不明校舎だけを警告',()=>{const c=setup(),now=new Date('2027-01-01T16:00:00Z');const item={name:'公式LINE（生徒名要確認）',kind:'欠席（公式LINE・要確認）',school:'大手町校',dateLabel:'2027/01/02'};assert.equal(c.findTodayAbsenceWarnings_([item],[{name:'別人',school:'神領校'}],now).length,0);assert.equal(c.findTodayAbsenceWarnings_([item],[{name:'別人',school:'大手町校'}],now).length,1);});
