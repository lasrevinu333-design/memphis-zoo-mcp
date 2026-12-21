// The package contains reviewed SQL. It must stay outside the checkout.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {closeSync,constants,fstatSync,linkSync,lstatSync,mkdtempSync,openSync,
  readFileSync,rmSync,writeFileSync} from 'node:fs';
import {dirname,join,resolve,sep} from 'node:path';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('../',import.meta.url));
const limit=8*1024*1024;
const options={cwd:root,encoding:'utf8',stdio:['ignore','pipe','pipe'],
  env:{PATH:process.env.PATH,HOME:process.env.HOME,LC_ALL:'C.UTF-8',GIT_OPTIONAL_LOCKS:'0',GIT_NO_LAZY_FETCH:'1',GIT_ALLOW_PROTOCOL:'file',
    GIT_NO_REPLACE_OBJECTS:'1'}};

export function selectionIdentity(){
  const git=(...args)=>execFileSync('git',args,options).trim();
  const commit=git('rev-parse','HEAD'),tree=git('rev-parse','HEAD^{tree}');
  assert.match(commit,/^[0-9a-f]{40}$/);
  assert.match(tree,/^[0-9a-f]{40}$/);
  return {commit,tree};
}

export function verifiedSelectionIdentity(){
  // Reuse the release inventory's clean checkout, index and tracked content checks.
  const before=selectionIdentity();
  const result=JSON.parse(execFileSync(process.execPath,
    ['scripts/refresh-integrated-backend-authority-release.mjs','--check'],options));
  assert.ok(result.ok&&result.mode==='check'&&result.source_tree===before.tree);
  assert.deepEqual(selectionIdentity(),before,'Candidate changed during review');
  return before;
}

export function privateSelectionPath(file){
  const path=resolve(file),parent=dirname(path);
  assert.ok(!path.startsWith(root)&&path+sep!==root,'Choose a destination outside the checkout');
  for(let p=parent;;p=dirname(p)){
    const dir=lstatSync(p);
    assert.ok(dir.isDirectory(),'Expected real directories');
    if(p===parent)assert.ok(dir.uid===process.getuid()&&(dir.mode&0o077)===0,'Private directory required');
    if(p===dirname(p))break;
  }
  return path;
}

const identity=s=>[s.dev,s.ino,s.mode,s.nlink,s.uid,s.size,s.mtimeNs,s.ctimeNs];
export function readSelectionFile(file){
  const path=privateSelectionPath(file);
  const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  try{
    const s=fstatSync(fd,{bigint:true});
    assert.ok(s.isFile()&&s.nlink===1n&&s.uid===BigInt(process.getuid())&&(s.mode&0o077n)===0n
      &&s.size>0n&&s.size<=BigInt(limit),'Bounded private package required');
    const bytes=readFileSync(fd);
    assert.equal(BigInt(bytes.length),s.size);
    assert.deepEqual(identity(fstatSync(fd,{bigint:true})),identity(s));
    assert.deepEqual(identity(lstatSync(path,{bigint:true})),identity(s));
    return bytes;
  }finally{closeSync(fd);}
}

export function saveSelectionFile(file,bytes){
  assert.ok(Buffer.isBuffer(bytes)&&bytes.length>0&&bytes.length<=limit);
  const path=privateSelectionPath(file);
  const temp=mkdtempSync(join(dirname(path),'.schedule-review-'));
  try{
    const staged=join(temp,'selection');
    writeFileSync(staged,bytes,{mode:0o600,flag:'wx',flush:true});
    assert.ok(readSelectionFile(staged).equals(bytes),'Incomplete package write');
    linkSync(staged,path);
  }finally{rmSync(temp,{recursive:true,force:true});}
}
