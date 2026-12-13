const {test}=require('node:test');
const assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const fs=require('node:fs');
const path=require('node:path');
const {once}=require('node:events');
const {renderPage,services,projects}=require('../site');

test('all published routes, internal links, anchors and project images resolve in both languages',()=>{
  const routes=['/','/our-work','/about','/contact',...Object.keys(services).map(s=>'/'+s)];
  for(const lang of ['en','es'])for(const route of routes){
    const html=renderPage(route,lang);assert.ok(html.includes(`<html lang="${lang}">`),route);
    assert.equal((html.match(/<h1>/g)||[]).length,1,route);
    const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]);assert.equal(ids.length,new Set(ids).size,`duplicate id in ${route}`);
    for(const [,href] of html.matchAll(/href="([^"?]+)(?:\?[^"#]*)?(?:#[^"]*)?"/g)){
      if(href==='https://maps.app.goo.gl/ERhRFbynu8uMsAgRA'||href==='https://search.google.com/local/writereview')continue;
      if(/^https?:\/\//.test(href))continue;
      if(href.startsWith('mailto:')||href.startsWith('tel:')||href.startsWith('?'))continue;
      if(href.startsWith('#')){assert.ok(ids.includes(href.slice(1)),`missing anchor ${href} on ${route}`);continue;}
      const pathname=href.split('#')[0];assert.ok(routes.includes(pathname)||fs.existsSync(path.join(__dirname,'../public',pathname)),`broken link ${href} on ${route}`);
    }
    for(const [,src] of html.matchAll(/(?:src|data-full)="([^"]+)"/g))assert.ok(fs.existsSync(path.join(__dirname,'../public',new URL(src,'http://localhost').pathname)),`missing asset ${src}`);
    assert.doesNotMatch(html,/https:\/\/commons\.wikimedia|Photo coming soon|Demo assistant/);
    assert.doesNotMatch(html,/project-(?:14|30)(?:-thumb)?\.webp/);
  }
  assert.equal(projects.length,44);assert.equal(new Set(projects.map(p=>p.src)).size,44);
  for(const project of projects){assert.ok(project.tags.length);for(const prop of ['src','thumb'])assert.ok(fs.statSync(path.join(__dirname,'../public',project[prop])).size>1000);}
});

test('each page displays a project photograph only once, including full image and thumbnail variants',()=>{
  const routes=['/','/our-work','/about',...Object.keys(services).map(name=>'/'+name)];
  for(const lang of ['en','es'])for(const route of routes){
    const html=renderPage(route,lang);
    const images=[...html.matchAll(/\bsrc="(\/assets\/projects\/[^"?]+)"/g)].map(match=>match[1].replace(/-thumb\.webp$/,'.webp'));
    assert.equal(images.length,new Set(images).size,`Repeated project photograph on ${route} (${lang})`);
  }
  const covers=Object.values(services).map(service=>service.image).filter(Boolean);
  assert.equal(covers.length,new Set(covers).size,'Service cover photographs should be different');
});

async function startServer(t,extra={}){
  const port=String(19000+Math.floor(Math.random()*10000));
  const child=spawn(process.execPath,['server.js'],{cwd:path.join(__dirname,'..'),env:{...process.env,PORT:port,PREVIEW_PASSWORD:'',LOCAL_PREVIEW:'',...extra},stdio:['ignore','pipe','pipe']});
  t.after(()=>child.kill());await once(child.stdout,'data');return 'http://127.0.0.1:'+port;
}
test('private staging protects pages and photos, rejects bad credentials and locks again after logout',async t=>{
  const base=await startServer(t,{PREVIEW_PASSWORD:'automated-test-only-password'});
  for(const p of ['/','/maintenance','/about','/contact','/our-work','/index.html']){
    const response=await fetch(base+p);const html=await response.text();assert.ok(html.includes('Private website preview'));assert.ok(!html.includes('Reliable Comfort.'));assert.match(response.headers.get('cache-control'),/no-store/);
  }
  assert.equal((await fetch(base+projects[0].src)).status,401);
  const incorrect=await fetch(base+'/preview-access',{method:'POST',body:new URLSearchParams({password:'incorrect'}),redirect:'manual'});assert.equal(incorrect.status,401);
  const login=await fetch(base+'/preview-access',{method:'POST',headers:{'x-forwarded-proto':'https'},body:new URLSearchParams({password:'automated-test-only-password'}),redirect:'manual'});
  assert.equal(login.status,303);const cookie=login.headers.get('set-cookie');assert.match(cookie,/HttpOnly/);assert.match(cookie,/SameSite=Lax/);assert.match(cookie,/Secure/);
  const auth={headers:{cookie:cookie.split(';')[0]}};
  assert.match(await (await fetch(base,auth)).text(),/Reliable Comfort\./);
  assert.equal((await fetch(base+projects[0].src,auth)).status,200);
  assert.equal((await fetch(base+'/server.js',auth)).status,404);
  for(const image of ['project-14.webp','project-14-thumb.webp','project-30.webp','project-30-thumb.webp'])assert.equal((await fetch(base+'/assets/projects/'+image,auth)).status,404,image);
  assert.equal((await fetch(base+'/.env',auth)).status,404);
  const tampered={headers:{cookie:cookie.split(';')[0]+'x'}};assert.ok((await (await fetch(base,tampered)).text()).includes('Private website preview'));
  const api=await fetch(base+'/api/chat',{...auth,method:'POST',headers:{...auth.headers,'content-type':'application/json'},body:JSON.stringify({message:'Maintenance'})});assert.equal(api.status,503);assert.equal((await api.json()).error,'AI_NOT_CONFIGURED');
  const quote=await fetch(base+'/api/inquiries',{method:'POST',headers:{'content-type':'application/json'},body:'{}'});assert.equal(quote.status,401);
  const crossSiteQuote=await fetch(base+'/api/inquiries',{...auth,method:'POST',headers:{...auth.headers,'content-type':'application/json',origin:'https://unrelated.example'},body:'{}'});assert.equal(crossSiteQuote.status,403);
  const invalidQuote=await fetch(base+'/api/inquiries',{...auth,method:'POST',headers:{...auth.headers,'content-type':'application/json',origin:base},body:'{}'});assert.equal(invalidQuote.status,422);
  const logout=await fetch(base+'/logout',{method:'POST',...auth,redirect:'manual'});assert.match(logout.headers.get('set-cookie'),/Max-Age=0/);
});
test('deployment fails closed if a preview password was omitted',async t=>{
  const base=await startServer(t);assert.equal((await fetch(base)).status,503);assert.equal((await fetch(base+'/health')).status,200);
});

test('public mode serves the website without preview access and permits indexing',async t=>{
  const base=await startServer(t,{PUBLIC_SITE:'1',PREVIEW_PASSWORD:'automated-test-only-password'});
  const response=await fetch(base);const html=await response.text();
  assert.equal(response.status,200);assert.match(html,/Reliable Comfort\./);assert.doesNotMatch(html,/Private website preview/);
  assert.equal(response.headers.get('x-robots-tag'),null);assert.match(html,/name="robots" content="index,follow,max-image-preview:large"/);
  assert.equal((await fetch(base+projects[0].src)).status,200);
  assert.equal(await (await fetch(base+'/robots.txt')).text(),'User-agent: *\nAllow: /\nSitemap: https://www.texcoldhvacservice.com/sitemap.xml\n');
  const sitemapResponse=await fetch(base+'/sitemap.xml');
  const sitemap=await sitemapResponse.text();
  assert.equal(sitemapResponse.status,200);
  assert.match(sitemapResponse.headers.get('content-type'),/^application\/xml/);
  for(const route of ['/','/maintenance','/service','/installation','/repair','/commercial','/generators','/our-work','/about','/contact']){
    assert.match(sitemap,new RegExp(`<loc>https://www\\.texcoldhvacservice\\.com${route==='/'?'\\/':route.replaceAll('/','\\/')}<\\/loc>`));
  }
  assert.equal((await (await fetch(base+'/health')).json()).privatePreview,false);
});

test('published pages include complete bilingual SEO metadata and valid structured data',()=>{
  const routes=['/','/our-work','/about','/contact',...Object.keys(services).map(s=>'/'+s)];
  const titles=new Set(),descriptions=new Set();
  for(const lang of ['en','es'])for(const route of routes){
    const html=renderPage(route,lang,{publicSite:true,email:'services@texcoldhvacservice.com'});
    const canonical='https://www.texcoldhvacservice.com'+route+(lang==='es'?'?lang=es':'');
    assert.ok(html.includes(`<link rel="canonical" href="${canonical}">`),`${route} ${lang}`);
    assert.match(html,/hreflang="en-US"/);assert.match(html,/hreflang="es-US"/);assert.match(html,/hreflang="x-default"/);
    assert.match(html,/property="og:title"/);assert.match(html,/name="twitter:card" content="summary_large_image"/);
    const title=html.match(/<title>([^<]+)<\/title>/)[1],description=html.match(/<meta name="description" content="([^"]+)"/)[1];
    assert.ok(title.length>=25&&title.length<=75,title);assert.ok(description.length>=100&&description.length<=180,description);
    titles.add(title);descriptions.add(description);
    const structured=JSON.parse(html.match(/<script type="application\/ld\+json">([^<]+)<\/script>/)[1]);
    assert.equal(structured['@context'],'https://schema.org');
    assert.ok(structured['@graph'].some(item=>item['@type']==='HVACBusiness'));
    assert.ok(structured['@graph'].some(item=>item['@type']==='WebPage'&&item.url===canonical));
    if(services[route.slice(1)]){
      assert.ok(structured['@graph'].some(item=>item['@type']==='Service'));
      assert.ok(structured['@graph'].some(item=>item['@type']==='FAQPage'&&item.mainEntity.length===services[route.slice(1)].faq.length));
    }
  }
  assert.equal(titles.size,routes.length*2);assert.equal(descriptions.size,routes.length*2);
});

test('public analytics tracks business conversions without customer details',()=>{
  const analytics=fs.readFileSync(path.join(__dirname,'../public/analytics.js'),'utf8');
  const app=fs.readFileSync(path.join(__dirname,'../public/app.js'),'utf8');
  for(const event of ['click_to_call','quote_request_click','language_change','service_selector_complete','generate_lead'])assert.match(analytics,new RegExp(event));
  assert.match(app,/name:'generate_lead'/);assert.match(app,/name:'service_selector_complete'/);
  assert.doesNotMatch(analytics,/\b(?:email|phone|address|name)\s*:/);
  assert.match(renderPage('/', 'en', {publicSite:true,analyticsId:'G-NNBX211FCG'}),/analytics\.js[^>]+G-NNBX211FCG/);
  assert.doesNotMatch(renderPage('/', 'en', {publicSite:false,analyticsId:'G-NNBX211FCG'}),/analytics\.js/);
});

test('AI assistant and WhatsApp handoff are rendered only when configured',()=>{
  const disabled=renderPage('/', 'en', {publicSite:true});
  assert.doesNotMatch(disabled,/data-assistant|wa\.me/);
  const enabled=renderPage('/', 'en', {publicSite:true,aiReady:true,whatsappPhone:'12812236761'});
  assert.match(enabled,/data-assistant/);assert.match(enabled,/Texcold AI/);assert.match(enabled,/https:\/\/wa\.me\/12812236761/);
  assert.doesNotMatch(enabled,/OPENAI_API_KEY|Bearer /);
  const spanish=renderPage('/', 'es', {publicSite:true,aiReady:true});
  assert.match(spanish,/Pregunta a Texcold IA/);assert.match(spanish,/Asistente virtual/);
});

test('preview login returns to a service deep link and rejects external redirects',async t=>{
  const password='deep-link-test-password';const base=await startServer(t,{PREVIEW_PASSWORD:password});
  const locked=await (await fetch(base+'/maintenance?lang=es')).text();
  assert.match(locked,/name="returnTo" value="\/maintenance\?lang=es"/);
  const login=await fetch(base+'/preview-access',{method:'POST',body:new URLSearchParams({password,returnTo:'/maintenance?lang=es'}),redirect:'manual'});
  assert.equal(login.status,303);assert.equal(login.headers.get('location'),'/maintenance?lang=es');
  const page=await (await fetch(base+login.headers.get('location'),{headers:{cookie:login.headers.get('set-cookie').split(';')[0]}})).text();
  assert.match(page,/<h1>Mantenimiento preventivo<\/h1>/);
  assert.match(page,/service=maintenance&amp;property=commercial|service=maintenance&property=commercial/);
  const aboutLogin=await fetch(base+'/preview-access',{method:'POST',body:new URLSearchParams({password,returnTo:'/about?lang=es'}),redirect:'manual'});
  assert.equal(aboutLogin.headers.get('location'),'/about?lang=es');
  const about=await (await fetch(base+'/about?lang=es',{headers:{cookie:aboutLogin.headers.get('set-cookie').split(';')[0]}})).text();
  assert.match(about,/<h1>Conoce a Texcold<\/h1>/);
  for(const returnTo of ['https://example.com/','//example.com/','/\\example.com/','/unknown']){
    const response=await fetch(base+'/preview-access',{method:'POST',body:new URLSearchParams({password,returnTo}),redirect:'manual'});
    assert.equal(response.headers.get('location'),'/',returnTo);
  }
});
