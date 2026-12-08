import {test} from 'node:test';
import assert from 'node:assert/strict';
import {runtime,archiveIndex,budget,sourcePolicy,refreshParameters,symbols,failureCode} from './capture_java_news.mjs';
import fs from 'node:fs';

test('provider diagnostics retain only a bounded code and never credentials or body text',()=>{
  assert.equal(failureCode({stderr:'secret=do-not-print ALPACA_HTTP_403 private-body'}),'ALPACA_HTTP_403');
  assert.equal(failureCode({stderr:'secret=do-not-print'}),'PIPELINE_OR_WORKER_FAILURE');
});

test('deployed ECR digest and exact source revision are required',()=>{
  const image='941490574871.dkr.ecr.us-east-2.amazonaws.com/shockgraph-java@sha256:'+'a'.repeat(64);
  assert.equal(runtime({image,sourceRevision:'b'.repeat(40)}).image,image);
  for(const bad of ['public/image:latest',image.replace('@sha256:',':latest-')])assert.throws(()=>runtime({image:bad,sourceRevision:'b'.repeat(40)}));
});
test('all catalog symbols keep immutable capture references without article bodies',()=>{
  const records=symbols.map(symbol=>({symbol,manifestSha256:'a'.repeat(64),inputSha256:'b'.repeat(64),headline:'not exported'}));
  assert.equal(archiveIndex(records).captures.length,5);assert.equal('headline' in archiveIndex(records).captures[0],false);
  assert.throws(()=>archiveIndex(records.slice(1)));assert.throws(()=>archiveIndex(records.map(r=>({...r,symbol:'WRONG'}))));
});
test('archive and shared private bucket budgets are enforced',()=>{
  assert.equal(budget([{Contents:[{Size:10}]}],20,100),30);
  assert.throws(()=>budget([{Contents:[{Size:90}]}],20,100));assert.throws(()=>budget([],20_000_001,8_000_000_000));assert.throws(()=>budget([{Contents:[{Size:-1}]}],20,100));
});
test('source usage policy is explicit and automated publication remains disabled',()=>{
  const policy=JSON.parse(fs.readFileSync(new URL('../configs/news-source-policy.json',import.meta.url)));
  assert.equal(sourcePolicy(policy).provider,'alpaca');
  assert.throws(()=>sourcePolicy({...policy,usage:{...policy.usage,allowed_public_display:true}}));
  assert.throws(()=>sourcePolicy({...policy,usage:{...policy.usage,allowed_llm_transfer:false}}));
});
test('only one private R2 news object and the deployed digest can reach the fixed worker',()=>{
  const image='941490574871.dkr.ecr.us-east-2.amazonaws.com/shockgraph-java@sha256:'+'a'.repeat(64);
  const url='https://'+'b'.repeat(32)+'.r2.cloudflarestorage.com/private-bucket/shockgraph/news/v1/captures/'+'c'.repeat(64)+'.tar.gz?X-Amz-Signature=fixture';
  assert.deepEqual(refreshParameters(image,'c'.repeat(64),url,'source-policy').Mode,['refresh']);
  assert.throws(()=>refreshParameters(image,'c'.repeat(64),url.replace('.r2.cloudflarestorage.com','.example.com'),'source-policy'));
});
