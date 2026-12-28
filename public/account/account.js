(function(){
  'use strict';
  KTUI.register('account', { pairs: [
    ['← Главное меню', '← Home'], ['Единый аккаунт', 'Companion account'],
    ['Один вход для всех разделов KT Companion.', 'One sign-in for all KT Companion services.'],
    ['Проверяем вход…', 'Checking your session…'], ['Забыли пароль?', 'Forgot password?'],
    ['Регистрационное имя', 'Registration name'], ['Почта и восстановление доступа', 'Email and account recovery'],
    ['Турнирный профиль и статистика', 'Tournament profile and stats'],
    ['Не удалось выполнить запрос', 'Request failed'], ['Сохранено', 'Saved'], ['Сохранить', 'Save']
  ] });
  const $=selector=>document.querySelector(selector);let mode='login';
  async function request(path, options={}) {
    const response=await fetch(path,{credentials:'same-origin',...options,headers:{'Content-Type':'application/json',...options.headers}});
    const body=await response.json().catch(()=>({}));if(!response.ok)throw Error(body.error||'Не удалось выполнить запрос');return body;
  }
  async function refresh(){
    const session=await KTCompanion.session();$('#account-login').hidden=!!session.user;$('#account-profile').hidden=!session.user;
    if(session.user){const {user}=await request('/api/account');$('#account-name').textContent=user.name;
      const form=$('#account-profile-form');
      form.dataset.accountId=user.id;
      for(const key of ['name','telegramContact','registerNickname']){
        const field=form.elements[key];
        field.value=field.defaultValue=user[key]||'';
      }
    }
    $('#account-status').textContent='';
  }
  for(const button of document.querySelectorAll('[data-auth-mode]'))button.addEventListener('click',()=>{
    mode=button.dataset.authMode;for(const choice of document.querySelectorAll('[data-auth-mode]'))choice.setAttribute('aria-pressed',String(choice===button));
    $('#account-registration').hidden=$('#account-registration').disabled=mode!=='register';
    $('#account-submit').textContent=mode==='register'?'Создать аккаунт':'Войти';
    KTAuthForm.setMode($('#account-auth-form'),mode);
    for(const field of $('#account-registration').querySelectorAll('input'))field.disabled=mode!=='register';
  });
  if (new URLSearchParams(location.search).get('mode') === 'register') {
    $('[data-auth-mode="register"]').click();
  }
  $('#account-auth-form').addEventListener('submit',async event=>{
    event.preventDefault();const button=$('#account-submit');button.disabled=true;$('#account-status').textContent='';
    try {const body=Object.fromEntries(new FormData(event.target));body.locale=KTUI?.locale()||'ru';
      await request('/api/'+(mode==='register'?'register':'login'),{method:'POST',body:JSON.stringify(body)});
      KTCompanion.changed();
      const next = new URLSearchParams(location.search).get('next');
      location.assign(KTCompanion.accountReturnUrl(next) || '/');
    }catch(error){$('#account-status').textContent=error.message;}finally{button.disabled=false;}
  });
  $('#account-profile-form').addEventListener('submit',async event=>{
    event.preventDefault();const button=event.target.querySelector('button');button.disabled=true;
    try{
      const form=event.target, patch={}, expectedProfile={};
      for(const [key,value] of new FormData(form)){
        const original=form.elements[key].defaultValue;
        if(value!==original){patch[key]=value;expectedProfile[key]=original;}
      }
      if(Object.keys(patch).length)await request('/api/account',{method:'PATCH',
        headers:{'X-KT-Account':form.dataset.accountId},body:JSON.stringify({...patch,expectedProfile})});
      await refresh();KTCompanion.changed();$('#account-status').textContent='Сохранено';
    }
    catch(error){$('#account-status').textContent=error.message;}finally{button.disabled=false;}
  });
  Promise.all([refresh(),request('/api/auth/email-config').then(config=>{$('#account-email-label').hidden=!config.enabled;$('#account-auth-form').elements.email.required=!!config.enabled;})])
    .catch(error=>{$('#account-status').textContent=error.message;});
})();
