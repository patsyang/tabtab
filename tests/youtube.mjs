import {test} from 'node:test';
import assert from 'node:assert/strict';
import {youtubeId, transcript, timestampLinks, subtitleChunks} from '../extension/youtube.js';

const id='aircAruvnKk';
const url='https://www.youtube.com/watch?v='+id;

test('仅匹配桌面播放页，拒绝错误视频入口，普通网页不受影响',()=>{
  assert.equal(youtubeId(url+'&list=abc'),id);
  assert.equal(youtubeId(url.replace('www.','')),id);
  for(const path of ['shorts/x','embed/x','live/x','watch?v=x','watch?v='+id+'&v='+id])
    assert.equal(youtubeId('https://www.youtube.com/'+path),false);
  assert.equal(youtubeId(url.replace('www.','m.')),false);
  assert.equal(youtubeId(url.replace('com','com.example')),null);
  assert.equal(youtubeId('https://www.youtube.com/results'),null);
});

test('字幕保留同秒行，拒绝空行、逆序、坏时间和超限',()=>{
  const rows=[['0:02','甲\n乙'],['0:02','丙'],['4:26:40','末']];
  const result=transcript(id,rows,100);
  assert.equal(result.body,'[00:02] 甲 乙\n[00:02] 丙\n[04:26:40] 末');
  assert.equal(result.youtube.lastSec,16000);
  for(const row of [['1:61','x'],['0:00',' '],['0:01','x'],['','x'],['-1:10','x'],['1:99:00','x']])
    assert.ok(transcript(id,[...rows,row],100).error);
  assert.ok(transcript(id,[],100).error);
  assert.match(transcript(id,rows,10).error,/2 MiB/);
});

test('仅链接有原始字幕且仍在本轮正文中的引用，不改代码与已有链接',()=>{
  const s={number:3,...transcript(id,[['0:01','x'],['1:10','y']],100)};
  const input='[3] [00:01]';
  assert.equal(timestampLinks(input,[s]),input+'('+url+'&t=1s)');
  for(const text of ['[2] [00:01]','[3] [00:03]','`[3] [00:01]`','~~~\n'+input+'\n~~~',input+'(https://example.org)','[例 '+input+'](https://example.org)'])
    assert.equal(timestampLinks(text,[s]),text);
  s.body='[00:03] 修改';
  assert.equal(timestampLinks(input+' [3] [00:03]',[s]),input+' [3] [00:03]');
});

test('长字幕按行分段，超长单行保留时间和完整字符',()=>{
  const text='[00:01] 示例\n[00:20] '+'你😀好'.repeat(50)+'\n[01:00] 结束';
  const parts=subtitleChunks(text,40);
  assert.ok(parts.every(s=>s.length<=40 && /^\[\d\d:\d\d\]/.test(s) && s.isWellFormed()));
  assert.equal(parts.join('').replaceAll('[00:20] ',''),text.replace('[00:20] ',''));
});
