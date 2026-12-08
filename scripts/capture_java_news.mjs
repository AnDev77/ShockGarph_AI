// Infrastructure orchestration only. All provider parsing, market arithmetic and summaries remain in Java.
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

export const symbols=['CAMT','SPCX','AVGO','QQQ','SPY'];
const imagePattern=/^941490574871\.dkr\.ecr\.us-east-2\.amazonaws\.com\/shockgraph-java@sha256:[a-f0-9]{64}$/;
const hashPattern=/^[a-f0-9]{64}$/;
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
export function runtime(value){
  if(!value||!imagePattern.test(value.image)||!/^([a-f0-9]{40})$/.test(value.sourceRevision)||Object.keys(value).length!==2)throw Error('Invalid verified runtime');return value;
}
export function sourcePolicy(value){
  if(value.version!==1||value.provider!=='alpaca'||!/^[-a-zA-Z0-9:._/]{1,200}$/.test(value.reference)
    ||!value.usage?.allowed_storage||!value.usage?.allowed_embedding||!value.usage?.allowed_llm_transfer||value.usage?.allowed_public_display!==false
    ||value.max_archive_bytes!==20_000_000||value.max_bucket_bytes!==8_000_000_000)throw Error('News source policy invalid');return value;
}
export function archiveIndex(entries){
  if(entries.length!==symbols.length||entries.some((e,i)=>e.symbol!==symbols[i]||!hashPattern.test(e.manifestSha256)||!hashPattern.test(e.inputSha256)))throw Error('Capture index scope invalid');
  return {version:1,captures:entries.map(({symbol,manifestSha256,inputSha256})=>({symbol,manifestSha256,inputSha256}))};
}
export function budget(pages,planned,max){
  let total=planned;if(!Number.isSafeInteger(planned)||planned<1||planned>20_000_000)throw Error('Archive budget exceeded');
  for(const page of pages)for(const item of page.Contents??[]){if(!Number.isSafeInteger(item.Size)||item.Size<0)throw Error('Invalid remote size');total+=item.Size;}
  if(total>max)throw Error('Private bucket budget exceeded');return total;
}
export function refreshParameters(image,digest,url,reference){
  if(!imagePattern.test(image)||!hashPattern.test(digest)||!/^https:\/\/[a-f0-9]{32}\.r2\.cloudflarestorage\.com\/[a-z0-9-]+\/shockgraph\/news\/v1\/captures\/[a-f0-9]{64}\.tar\.gz\?[^\s#]+$/.test(url)
    ||!/^[-a-zA-Z0-9:._/]{1,200}$/.test(reference))throw Error('Refresh parameters invalid');
  return {Mode:['refresh'],ImageDigest:[image.split('@')[1]],CaptureSha256:[digest],CaptureUrl:[url],SourcePolicyReference:[reference]};
}
const call=(file,args,options={})=>execFileSync(file,args,{encoding:'utf8',timeout:180_000,maxBuffer:2_000_000,...options});
const aws=(args,options)=>call('aws',['--region','us-east-2','--no-cli-pager',...args],options);
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function dispatch(parameters,env,temp){
  if(!/^arn:aws:iam::941490574871:role\/[a-zA-Z0-9+=,.@_-]+$/.test(env.NEWS_RUN_ROLE_ARN??'')||!hashPattern.test(env.NEWS_SSM_DOCUMENT_SHA256??''))throw Error('Fixed AWS dispatch configuration missing');
  const file=path.join(temp,'news-ssm-parameters.json');fs.writeFileSync(file,JSON.stringify(parameters),{mode:0o600});
  const id=aws(['ssm','send-command','--instance-ids','i-00100b73b3175c390','--document-name','ShockGraph-RefreshDailyV1','--document-version','1',
    '--document-hash',env.NEWS_SSM_DOCUMENT_SHA256,'--document-hash-type','Sha256','--parameters',`file://${file}`,'--query','Command.CommandId','--output','text']).trim();
  if(!/^[a-f0-9-]{36}$/.test(id))throw Error('Invalid SSM receipt');
  for(let n=0;n<290;n++){
    await pause(n===0?1500:15_000);
    let result;try{result=JSON.parse(aws(['ssm','get-command-invocation','--instance-id','i-00100b73b3175c390','--command-id',id]));}catch{if(n<4)continue;throw Error('SSM result unavailable');}
    if(['Pending','InProgress','Delayed'].includes(result.Status))continue;
    if(result.Status!=='Success')throw Error('Daily worker failed; inspect private report');
    const prefix=parameters.Mode[0]==='describe'?'DAILY_RUNTIME_V1=':'DAILY_REFRESH_V1=';
    const line=result.StandardOutputContent?.split(/\r?\n/).find(line=>line.startsWith(prefix));
    if(!line||line.length>8000)throw Error('Missing bounded worker result');return JSON.parse(line.slice(prefix.length));
  }throw Error('Daily worker deadline exceeded');
}
export async function main(env=process.env){
  const temp=env.RUNNER_TEMP;if(!temp)throw Error('Runner private directory missing');
  const policy=sourcePolicy(JSON.parse(fs.readFileSync('configs/news-source-policy.json','utf8')));
  const deployed=runtime(await dispatch({Mode:['describe']},env,temp));
  const compare=JSON.parse(call('gh',['api',`repos/AnDev77/doChallenge/compare/${deployed.sourceRevision}...main`]));
  if(!['ahead','identical'].includes(compare.status)||compare.base_commit?.sha!==deployed.sourceRevision)throw Error('Deployed revision is not on main');
  const registry=deployed.image.split('/')[0];
  const password=aws(['ecr','get-login-password']);
  call('docker',['login','--username','AWS','--password-stdin',registry],{input:password});
  call('docker',['pull',deployed.image],{timeout:300_000});
  const revision=call('docker',['image','inspect',deployed.image,'--format','{{index .Config.Labels "org.opencontainers.image.revision"}}']).trim();
  if(revision!==deployed.sourceRevision)throw Error('ECR source revision mismatch');
  const captures=path.join(temp,'shockgraph-news-capture');fs.mkdirSync(captures,{mode:0o700});
  for(const symbol of symbols){
    call('docker',['run','--rm','--read-only','--tmpfs','/tmp:rw,noexec,nosuid,size=32m','--memory','512m','--cpus','1',
      '--user',`${process.getuid()}:${process.getgid()}`,'-e','ALPACA_API_KEY_ID','-e','ALPACA_API_SECRET_KEY','-e','ALPACA_TRADING_ENVIRONMENT',
      '-v',`${captures}:/captures`,'--entrypoint','java',deployed.image,'-Xmx256m','-Dloader.main=com.fitmeet.daily.NewsCaptureMain','-cp','/app/app.jar',
      'org.springframework.boot.loader.launch.PropertiesLauncher','latest',symbol,'/captures'],{timeout:180_000});
  }
  const index=archiveIndex(symbols.map(symbol=>JSON.parse(fs.readFileSync(path.join(captures,`${symbol}-capture.json`),'utf8'))));
  fs.writeFileSync(path.join(captures,'index.json'),JSON.stringify(index),{mode:0o600});
  const archive=path.join(temp,'news-captures.tar.gz');call('tar',['-czf',archive,'-C',captures,'.']);
  const bytes=fs.readFileSync(archive),digest=sha(bytes);if(bytes.length>policy.max_archive_bytes)throw Error('News archive byte bound');
  if(!/^[a-f0-9]{32}$/.test(env.SHOCKGRAPH_R2_ACCOUNT_ID??'')||!/^[-a-z0-9]{3,63}$/.test(env.SHOCKGRAPH_R2_BUCKET??''))throw Error('Private R2 configuration missing');
  const endpoint=`https://${env.SHOCKGRAPH_R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,bucket=env.SHOCKGRAPH_R2_BUCKET;
  const config=path.join(temp,'news-r2-config');fs.writeFileSync(config,'[default]\nregion = auto\ns3 =\n    addressing_style = path\n',{mode:0o600});
  const r2env={...env,AWS_CONFIG_FILE:config,AWS_DEFAULT_REGION:'auto',AWS_REGION:'auto',AWS_ACCESS_KEY_ID:env.SHOCKGRAPH_R2_ACCESS_KEY_ID,AWS_SECRET_ACCESS_KEY:env.SHOCKGRAPH_R2_SECRET_ACCESS_KEY,AWS_SESSION_TOKEN:''};
  const r2=args=>call('aws',['--endpoint-url',endpoint,'--region','auto','--no-cli-pager',...args],{env:r2env});
  const pages=[];let cursor=null;const seen=new Set();
  for(let n=0;;n++){
    if(n>=200)throw Error('Private bucket listing bound');const page=JSON.parse(r2(['s3api','list-objects-v2','--bucket',bucket,'--max-keys','1000',...(cursor?['--continuation-token',cursor]:[])]));pages.push(page);
    if(!page.IsTruncated)break;cursor=page.NextContinuationToken;if(!cursor||seen.has(cursor))throw Error('Incomplete private bucket listing');seen.add(cursor);
  }
  budget(pages,bytes.length,policy.max_bucket_bytes);
  const key=`shockgraph/news/v1/captures/${digest}.tar.gz`;
  try{r2(['s3api','put-object','--bucket',bucket,'--key',key,'--body',archive,'--if-none-match','*','--metadata',`sha256=${digest}`]);}
  catch{const meta=JSON.parse(r2(['s3api','head-object','--bucket',bucket,'--key',key]));if(meta.Metadata?.sha256!==digest||meta.ContentLength!==bytes.length)throw Error('Private archive collision');}
  const checked=path.join(temp,'news-readback.tar.gz');r2(['s3api','get-object','--bucket',bucket,'--key',key,checked]);
  if(sha(fs.readFileSync(checked))!==digest)throw Error('Private archive readback mismatch');
  const url=r2(['s3','presign',`s3://${bucket}/${key}`,'--expires-in','900']).trim();process.stdout.write(`::add-mask::${url}\n`);
  const result=await dispatch(refreshParameters(deployed.image,digest,url,policy.reference),env,temp);
  if(result.version!==1||!Array.isArray(result.results)||result.results.length!==5||result.results.some((r,i)=>r.symbol!==symbols[i]||!hashPattern.test(r.inputSha256)||!/^DAILY_RESULT_V1 publicationId=[a-f0-9-]{36} contentSha256=[a-f0-9]{64} status=(REVIEW|APPROVED)$/.test(r.result)))throw Error('Daily result scope mismatch');
  process.stdout.write(`NEWS_PIPELINE_V1 captures=${result.results.length} archiveSha256=${digest} reviewOnly=true\n`);
}
export function failureCode(error){
  const source=String(error?.stderr??'')+String(error?.stdout??'');
  return source.match(/ALPACA_HTTP_(?:400|401|403|404|429|5[0-9]{2})\b/)?.[0]??'PIPELINE_OR_WORKER_FAILURE';
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(error=>{process.stderr.write(`NEWS_PIPELINE_FAILED code=${failureCode(error)} inspect private worker records\n`);process.exitCode=1;});
