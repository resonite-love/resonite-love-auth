import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {randomUUID, createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import {mkdirSync, openSync, closeSync} from 'node:fs';
import express from 'express';
import cookieParser from 'cookie-parser';
import {PrismaClient} from '@prisma/client';
import {createDirectoryRouter} from '../build/directory.mjs';

test('service profile lookup and administrator directory', async t => {
  assert.match(process.env.DATABASE_URL ?? '', /\/auth_profile_test(?:\?|$)/, 'Use only the isolated profile database');
  const db = new PrismaClient();
  const ids = ['00000000-0000-4000-8000-000000000001', randomUUID(), randomUUID(), randomUUID()];
  const alias = randomUUID();
  const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j9eQAAAAASUVORK5CYII=';
  const target = await db.user.create({data: {id: ids[0], displayName: 'Profile fixture', resoniteUserId: 'U-profile-test',
    resoniteUsername: 'profile_resonite', discordId: '100000000000000001', misskeyId: 'legacy-test-id', avatar: {create: {dataUrl: image}},
    aliases: {create: {id: alias}}, misskeyAccounts: {create: {origin: 'https://misskey.grid-space.io', externalUserId: 'shared-test-id', username: 'fixture'}}}});
  const admin = await db.user.create({data: {id: ids[1], displayName: 'Admin fixture'}});
  const other = await db.user.create({data: {id: ids[2], displayName: 'Other fixture',
    misskeyAccounts: {create: {origin: 'https://misskey.resonite.love', externalUserId: 'shared-test-id', username: 'fixture'}}}});
  const pending = await db.user.create({data: {id: ids[3], displayName: 'Pending fixture', registrationPending: true}});
  const adminAlias = randomUUID();
  await db.userAlias.create({data: {id: adminAlias, userId: admin.id}});
  const app = express();
  app.use(express.json(), cookieParser());
  const origin = 'http://127.0.0.1:3412';
  app.use('/api', createDirectoryRouter({prisma: db, origin, adminIds: ['koko_' + adminAlias], getSession: async req =>
    req.cookies.auth_test_session === 'admin' ? admin : req.cookies.auth_test_session === 'ordinary' ? target : null}));
  const server = app.listen(3412, '127.0.0.1'); await once(server, 'listening');
  const request = async (path, {method='GET', cookie, token, body, requestOrigin=origin}={}) => {
    const response=await fetch(origin+'/api'+path,{method,headers:{'Content-Type':'application/json',
      ...(cookie?{Cookie:'auth_test_session='+cookie}:{}),...(token?{Authorization:'Bearer '+token}:{}),...(requestOrigin?{Origin:requestOrigin}:{})},
    ...(body===undefined?{}:{body:JSON.stringify(body)})});
    return {status:response.status,body:await response.json(),cache:response.headers.get('cache-control')};
  };
  let key;
  try {
    await t.test('only explicitly allowlisted administrators can inspect users or issue keys',async()=>{
      assert.equal((await request('/admin/me')).status,401);
      assert.equal((await request('/admin/me',{cookie:'ordinary'})).body.isAdmin,false);
      assert.equal((await request('/admin/me',{cookie:'admin'})).body.isAdmin,true);
      for(const path of ['/admin/users','/admin/users/'+target.id,'/admin/service-keys']) {
        assert.equal((await request(path)).status,401);
        assert.equal((await request(path,{cookie:'ordinary'})).status,403);
      }
      for(const requestOrigin of [null,'https://untrusted.example']) assert.equal((await request('/admin/service-keys',{method:'POST',cookie:'admin',requestOrigin,body:{name:'bad'}})).status,403);
      assert.equal((await request('/admin/service-keys',{method:'POST',cookie:'ordinary',body:{name:'bad'}})).status,403);
      for(const body of [{name:''},{name:'bad',scopes:['admin']},{name:'bad',expiresAt:'2000-01-01'},{name:'bad\nname'}]) {
        assert.equal((await request('/admin/service-keys',{method:'POST',cookie:'admin',body})).status,400);
      }
    });
    await t.test('service keys are hashed, returned once and cannot access administrative routes',async()=>{
      const created=await request('/admin/service-keys',{method:'POST',cookie:'admin',body:{name:'test key'}});
      assert.equal(created.status,201);key=created.body;
      assert.match(key.secret,/^kap_[A-Za-z0-9_-]{43}$/);
      assert.deepEqual(key.scopes,['profile:read']);
      const stored=await db.serviceApiKey.findUniqueOrThrow({where:{id:key.id}});
      assert.equal(stored.tokenHash,createHash('sha256').update(key.secret).digest('hex'));
      const listed=await request('/admin/service-keys',{cookie:'admin'});
      assert(!JSON.stringify(listed.body).includes(key.secret));
      assert(!JSON.stringify(listed.body).includes('tokenHash'));
      assert.equal((await request('/admin/users',{token:key.secret})).status,401);
    });
    await t.test('all supported identifiers and old Auth aliases return only the same name and avatar',async()=>{
      const subjects=[{type:'kokoauth',id:target.id},{type:'kokoauth',id:'koko_'+target.id},{type:'kokoauth',id:alias},
        {type:'resonite',id:target.resoniteUserId},{type:'discord',id:target.discordId},
        {type:'misskey',id:'shared-test-id',origin:'https://misskey.grid-space.io'},
        {type:'misskey',id:target.misskeyId,origin:'https://misskey.resonite.love'}];
      const result=await request('/profiles/lookup',{method:'POST',token:key.secret,body:{subjects}});
      assert.equal(result.status,200);assert.match(result.cache,/no-store/);
      for(const profile of result.body.profiles) assert.deepEqual(profile,{displayName:'Profile fixture',avatarDataUrl:image});
      const scoped=await request('/profiles/lookup',{method:'POST',token:key.secret,body:{subjects:[{type:'misskey',id:'shared-test-id',origin:'https://misskey.resonite.love'}]}});
      assert.deepEqual(scoped.body.profiles,[{displayName:other.displayName,avatarDataUrl:null}]);
      const unknown=await request('/profiles/lookup',{method:'POST',token:key.secret,body:{subjects:[{type:'kokoauth',id:pending.id},{type:'resonite',id:'U-missing'}]}});
      assert.deepEqual(unknown.body.profiles,[null,null]);
      assert((await db.serviceApiKey.findUniqueOrThrow({where:{id:key.id}})).lastUsedAt);
    });
    await t.test('lookup rejects missing keys, malformed subjects and unsupported origins',async()=>{
      assert.equal((await request('/profiles/lookup',{method:'POST',body:{subjects:[]}})).status,401);
      assert.equal((await request('/profiles/lookup',{method:'POST',token:'kap_'+ 'x'.repeat(43),body:{subjects:[]}})).status,401);
      for(const subjects of [[],Array.from({length:51},()=>({type:'kokoauth',id:target.id})),[{type:'misskey',id:'x'}],
        [{type:'misskey',id:'x',origin:'https://evil.example'}],[{type:'kokoauth',id:'koko_'}],[{type:'resonite',id:'a\nb'}],
        [{type:'email',id:'x'}],[{type:'discord',id:'x',origin:'https://misskey.grid-space.io'}]]) {
        assert.equal((await request('/profiles/lookup',{method:'POST',token:key.secret,body:{subjects}})).status,400);
      }
      await db.serviceApiKey.update({where:{id:key.id},data:{scopes:[]}});
      assert.equal((await request('/profiles/lookup',{method:'POST',token:key.secret,body:{subjects:[{type:'kokoauth',id:target.id}]}})).status,403);
      await db.serviceApiKey.update({where:{id:key.id},data:{scopes:['profile:read'],expiresAt:new Date(0)}});
      assert.equal((await request('/profiles/lookup',{method:'POST',token:key.secret,body:{subjects:[{type:'kokoauth',id:target.id}]}})).status,401);
      await db.serviceApiKey.update({where:{id:key.id},data:{expiresAt:null}});
    });
    await t.test('directory supports ID and linked username search, alias detail and stable paging',async()=>{
      const suffix=randomUUID();
      const more=Array.from({length:25},(_,i)=>({id:randomUUID(),displayName:'paging-'+suffix,createdAt:new Date(1700000000000+i)}));
      ids.push(...more.map(x=>x.id));await db.user.createMany({data:more});
      const first=await request('/admin/users?q=paging-'+suffix,{cookie:'admin'});
      assert.equal(first.body.users.length,20);assert(first.body.nextCursor);
      const second=await request('/admin/users?q=paging-'+suffix+'&cursor='+first.body.nextCursor,{cookie:'admin'});
      assert.equal(second.body.users.length,5);assert.equal(second.body.nextCursor,null);
      assert.equal(new Set([...first.body.users,...second.body.users].map(x=>x.id)).size,25);
      const searched=await request('/admin/users?q=fixture',{cookie:'admin'});
      assert(searched.body.users.some(x=>x.id===target.id));
      const detail=await request('/admin/users/'+alias,{cookie:'admin'});
      assert.equal(detail.body.id,target.id);assert(detail.body.aliases.includes(alias));
      assert.equal((await request('/admin/users/missing',{cookie:'admin'})).status,404);
    });
    await t.test('directory searches linked IDs, partial IDs and instance-qualified handles',async()=>{
      const search = async query => {
        const response = await request('/admin/users?q='+encodeURIComponent(query),{cookie:'admin'});
        assert.equal(response.status,200);return response.body.users.map(user=>user.id);
      };
      for (const query of [target.id, 'koko_'+target.id, alias, 'koko_'+alias, alias.slice(0,20),
        'U-profile-test', 'U-PROFILE', 'profile_resonite', '100000000000000001', '0000000000000001', 'legacy-test']) {
        assert.deepEqual(await search(query),[target.id],query);
      }
      assert.deepEqual(new Set(await search('shared-test-id')),new Set([target.id,other.id]));
      for (const query of ['@fixture@misskey.grid-space.io', 'fixture@MISSKEY.GRID-SPACE.IO',
        'shared-test-id@misskey.grid-space.io']) assert.deepEqual(await search(query),[target.id]);
      assert.deepEqual(await search('@fixture@misskey.resonite.love'),[other.id]);
      assert.deepEqual(await search('legacy-test-id@misskey.resonite.love'),[target.id]);
      for (const query of ['@fixt@misskey.grid-space.io','legacy-test-id@misskey.grid-space.io',
        '@fixture@unsupported.example','%', '\\', '@']) assert.deepEqual(await search(query),[],query);
      assert.deepEqual(await search('_'),[target.id]);
      for (const query of ['x'.repeat(257), 'bad\nquery']) {
        assert.equal((await request('/admin/users?q='+encodeURIComponent(query),{cookie:'admin'})).status,400);
      }
      assert.equal((await request('/admin/users?q=shared-test-id',{cookie:'ordinary'})).status,403);
    });
    await t.test('revocation is idempotent and removes lookup access',async()=>{
      const revoked=await request('/admin/service-keys/'+key.id,{method:'DELETE',cookie:'admin'});
      assert.equal(revoked.status,200);assert(revoked.body.revokedAt);
      assert.equal((await request('/admin/service-keys/'+key.id,{method:'DELETE',cookie:'admin'})).body.revokedAt,revoked.body.revokedAt);
      assert.equal((await request('/profiles/lookup',{method:'POST',token:key.secret,body:{subjects:[{type:'kokoauth',id:target.id}]}})).status,401);
    });
    if(process.env.RUN_POSTMAN==='1') await t.test('saved Postman contract passes against the real local router',async()=>{
      mkdirSync('.tmp',{recursive:true});const output=openSync('.tmp/profiles-postman.txt','w');
      try {await new Promise((resolve,reject)=>{
        const child=spawn('postman',['collection','run','postman/collections/profiles','--no-report-events'],{shell:true,windowsHide:true,stdio:['ignore',output,output]});
        child.on('error',reject);child.on('exit',code=>code===0?resolve():reject(new Error('Postman failed; inspect .tmp/profiles-postman.txt')));
      });}finally{closeSync(output);}
    });
  } finally {
    server.close();await once(server,'close');
    await db.serviceApiKey.deleteMany({where:{createdById:{in:ids}}});
    await db.log.deleteMany({where:{userId:{in:ids}}});
    await db.user.deleteMany({where:{id:{in:ids}}});await db.$disconnect();
  }
});
