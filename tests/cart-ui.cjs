// Executar na raiz da loja com playwright-core, Chrome e three@0.160.0.
const {chromium} = require('playwright-core');
const assert = require('node:assert/strict');
const path = require('node:path');
const sizes = [[320,568],[358,750],[360,800],[390,844],[430,932],[768,1024],[818,1024],[820,1180],[1024,768],[1024,600],[1280,720],[1280,800],[1366,768],[1440,900],[1536,864],[1920,1080],[2560,1440],[3840,2160]];
const origin = 'http://127.0.0.1:4321';
const three = path.resolve(path.dirname(require.resolve('three')), '..');
const prefix = '/npm/three@0.160.0/';
const state = {items:['manga','rosa'].map(sku=>({kind:'unit',skus:[sku]})), pending:null};

async function main(){
  const browser = await chromium.launch({channel:'chrome',args:['--mute-audio']});
  try {
    const page = await browser.newPage({reducedMotion:'reduce'});
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)});
    await page.route('**/*',route=>{
      const u = new URL(route.request().url());
      if(u.pathname.startsWith('/api/')) return route.fulfill({status:503,json:{}});
      const module = u.host==='cdn.jsdelivr.net' && u.pathname.startsWith(prefix);
      if(!module && u.origin!==origin) return route.abort();
      const root = module ? three : process.cwd();
      const name = module ? u.pathname.slice(prefix.length) : u.pathname.slice(1) || 'index.html';
      const file = path.resolve(root,name);
      if(!file.startsWith(root+path.sep)) return route.abort();
      return route.fulfill({path:file,headers:{'Access-Control-Allow-Origin':'*'},
        contentType:/\.m?js$/.test(file)?'text/javascript':undefined}).catch(()=>route.abort());
    });
    await page.addInitScript(data=>{
      if(!localStorage.getItem('edy_cart_items')) localStorage.setItem('edy_cart_items',JSON.stringify(data));
    },state);
    await page.goto(origin,{waitUntil:'domcontentloaded'});
    await page.waitForSelector('#cartList [data-remove]',{state:'attached'});
    await page.click('#basket');
    const clear = page.locator('#cartClear');
    const item = page.locator('#cartList [data-remove]').first();
    const read = ()=>page.evaluate(()=>JSON.parse(localStorage.getItem('edy_cart_items')));
    async function confirm(button,accept){
      const dialog = page.waitForEvent('dialog');
      const click = button.click();
      const d = await dialog;
      assert.equal(d.type(),'confirm');
      await (accept?d.accept():d.dismiss());
      await click;
    }
    for(const [width,height] of sizes){
      await page.setViewportSize({width,height});
      assert(await clear.evaluate(el=>el.getBoundingClientRect().right<=innerWidth+1 && el.getBoundingClientRect().left>=-1),String(width));
    }
    await page.setViewportSize({width:390,height:844});
    await page.evaluate(()=>{
      const write = Storage.prototype.setItem;
      Storage.prototype.setItem = function(key,value){
        if(key==='edy_cart_items'){
          Storage.prototype.setItem = write;
          throw new DOMException('Sem espaço','QuotaExceededError');
        }
        return write.call(this,key,value);
      };
    });
    await confirm(clear,true);
    await page.getByText(/Não foi possível atualizar o carrinho/).waitFor();
    assert.deepEqual(await read(),state);
    assert.equal(await page.locator('#cartList [data-remove]').count(),2);
    await confirm(item,false);
    await confirm(clear,false);
    assert.deepEqual(await read(),state);
    await page.evaluate(data=>localStorage.setItem('edy_cart_items',JSON.stringify(data)),{...state,items:[...state.items].reverse()});
    await confirm(item,true);
    await page.getByText(/O carrinho mudou/).waitFor();
    assert.equal((await read()).items.length,2);
    await confirm(item,true);
    await page.getByText('Item removido.').waitFor();
    assert.deepEqual((await read()).items,[state.items[0]]);
    await confirm(clear,true);
    await page.getByText('Carrinho limpo.').waitFor();
    assert.deepEqual((await read()).items,[]);
    await page.click('#cartClose');
    await page.locator('.add').first().evaluate(el=>el.click());
    await page.waitForFunction(()=>JSON.parse(localStorage.getItem('edy_cart_items')).items.length===1);
    await page.click('#basket');
    assert.equal(await page.locator('#cartStatus').textContent(),'');
    await page.evaluate(data=>localStorage.setItem('edy_cart_items',JSON.stringify(data)),
      {...state,pending:{key:'00112233-4455-4677-8899-aabbccddeeff',lineCount:1}});
    await page.reload({waitUntil:'domcontentloaded'});
    await page.waitForSelector('#cartList [data-remove]',{state:'attached'});
    assert(await clear.isDisabled() && await item.isDisabled());
    await page.locator('a[href="./privacidade.html"]').click();
    await page.getByText('__Host-edy-demo-session').waitFor();
    for(const [width,height] of sizes){
      await page.setViewportSize({width,height});
      for(const zoom of [1,2]){
        assert(await page.evaluate(z=>{
          document.documentElement.style.fontSize=(z*100)+'%';
          return document.documentElement.scrollWidth<=innerWidth+1;
        },zoom),String(width));
      }
    }
    assert.deepEqual(errors,[]);
    console.log('OK: carrinho, confirmação, estado concorrente, pedido pendente e privacidade.',sizes.length,'telas');
  } finally { await browser.close(); }
}
main().catch(error=>{console.error(error);process.exitCode=1});
