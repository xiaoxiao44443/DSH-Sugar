'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const file = process.argv[2] || path.resolve(__dirname, '../app/src/main/assets/sugar-shell.js');
const source = fs.readFileSync(file, 'utf8');
const start = source.indexOf('  function push(stack, entry) {');
const end = source.indexOf('  function state() {', start);
assert.ok(start > 0 && end > start, 'Actual shell history functions must exist');
let assertions = 0;
const eq = (a, b) => { assert.deepEqual(a, b); assertions++; };
const mark = (key, reachable = true) => ({key, reachable: () => reachable, restore() { throw Error('seeding must never navigate'); }});
function fixture(seeds, options = {}) {
  let calls = 0;
  const context = vm.createContext({window: {SugarNavigation: {restorationBackBookmarks() { calls++; return seeds; }}},
    Set, Array});
  vm.runInContext('const past=[],future=[];let visit,swipePeer,tab=null;\n' + source.slice(start,end) +
    '\n globalThis.test={record,availability,read:()=>({past:past.map(x=>x.key),future:future.map(x=>x.key),visit:visit?.key,peer:swipePeer}),settings:()=>{tab="settings"},pushPast:x=>past.push(x)};', context);
  if(options.settings)context.test.settings();
  return {test:context.test, calls:()=>calls, read:()=>JSON.parse(JSON.stringify(context.test.read()))};
}
const chat = {key:'dsh/chat',mark:mark('chat')};
const f=fixture([mark('home')]);f.test.record(chat);
eq(f.read(),{past:['dsh/home'],future:[],visit:'dsh/chat',peer:{key:'dsh/home',direction:'back'}});
eq(JSON.parse(JSON.stringify(f.test.availability({canBack:true}))),{canBack:true,canForward:false,swipeDirection:'back'});
f.test.record({key:'dsh/next',mark:mark('next')});eq(f.calls(),1);eq(f.read().past,['dsh/home','dsh/chat']);
const panel=fixture([mark('home'),mark('chat')]);panel.test.record({key:'dsh/plugins',mark:mark('plugins')});
eq(panel.read().past,['dsh/home','dsh/chat']);eq(panel.read().peer,{key:'dsh/chat',direction:'back'});
panel.test.record(chat,true);eq(panel.read().past,['dsh/home']);eq(panel.read().future,['dsh/plugins']);
eq(panel.calls(),1);
const clean=fixture([mark('home'),mark('home'),mark('chat'),mark('gone',false)]);clean.test.record(chat);
eq(clean.read().past,['dsh/home']);
const none=fixture(null);none.test.record(chat);eq(none.read().past,[]);eq(none.read().peer,null);
const settings=fixture([mark('home')],{settings:true});settings.test.record({key:'sugar/settings',tab:'settings'});
eq(settings.calls(),0);eq(settings.read().past,[]);
const existing=fixture([mark('home')]);existing.test.pushPast({key:'dsh/previous',mark:mark('previous')});existing.test.record(chat);
eq(existing.calls(),0);eq(existing.read().past,['dsh/previous']);
const stale=fixture([mark('home',false)]);stale.test.record(chat);eq(stale.read().past,[]);
console.log(JSON.stringify({passed:true,assertions,scope:'Actual Sugar shell history functions; restoration bookmarks seed back/swipe without navigation.'}));
