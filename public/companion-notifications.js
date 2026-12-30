(function(){
  'use strict';
  const host=document.querySelector('.companion-tools');if(!host)return;
  const styles=document.createElement('link');styles.rel='stylesheet';styles.href='/companion-notifications.css?v=shared-702c8ad46d94';document.head.append(styles);
  const panel=document.createElement('details');panel.className='shared-notifications';panel.hidden=true;
  const toggle=document.createElement('summary');toggle.setAttribute('aria-label','Уведомления');
  toggle.innerHTML='<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9Z"/><path d="M10 21h4"/></svg>';
  const badge=document.createElement('span');badge.className='shared-notification-badge';badge.setAttribute('aria-hidden','true');toggle.append(badge);
  const popup=document.createElement('section');popup.className='shared-notification-popup';popup.setAttribute('aria-label','Уведомления');
  const heading=document.createElement('h2'),header=document.createElement('div'),close=document.createElement('button'),backdrop=document.createElement('div'),list=document.createElement('div'),status=document.createElement('p'),readAll=document.createElement('button');
  status.setAttribute('role','status');readAll.type='button';header.className='shared-notification-header';list.className='shared-notification-list';
  close.type='button';close.className='shared-notification-close';close.textContent='×';backdrop.className='shared-notification-backdrop';
  header.append(heading,readAll,close);popup.append(header,status,list);panel.append(toggle,backdrop,popup);host.append(panel);
  let inbox=null,busy=null,userId=null,generation=0,identityKnown=false;
  const english=()=>window.KTAppearance?.locale==='en';
  const title=item=>item.type==='result_change'
    ? (item.action==='annul' ? (english()?'Void duplicate game':'Отмена дубля игры') : (english()?'Result correction':'Исправление результата'))
    : item.type==='tournament_provider_invitation'
    ? (english()?'Organization invitation':'Приглашение в организацию')
    : item.title||({studio_review:english()?'New team review':'Новый обзор команды',studio_comment:english()?'New team discussion message':'Сообщение в обсуждении команды',game_challenge:english()?'Game challenge':'Вызов на игру',table_game:item.state==='removed'?(english()?'Your opponent removed the game from the TTS table':'Соперник удалил игру со стола TTS'):(english()?'The game from the TTS table is saved':'Игра со стола TTS сохранена'),team_invitation:english()?'Team invitation':'Приглашение в команду',tournament_started:english()?'Tournament started':'Турнир начался',tournament_pairing:english()?'Your pairing is ready':'Опубликована ваша пара',team_tournament_pairing:english()?'Team pairing is ready':'Опубликована командная пара'})[item.type]||'KT Companion';
  function destination(item){try{const url=new URL(item.href?.startsWith('#/')?'/tournament'+item.href:item.href||'/',location.origin);return url.origin===location.origin?url.href:'/';}catch{return '/';}}
  async function api(path,body){const response=await fetch('/api/notifications'+path,{credentials:'same-origin',cache:'no-store',...(body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});if(!response.ok){const error=Error(english()?'Notifications are temporarily unavailable':'Уведомления временно недоступны');error.status=response.status;throw error;}return response.json();}
  function render(){
    heading.textContent=english()?'Notifications':'Уведомления';readAll.textContent=english()?'Mark all as read':'Прочитать все';close.setAttribute('aria-label',english()?'Close':'Закрыть');
    const count=Math.max(0,Math.floor(Number(inbox?.unreadCount)||0));
    badge.hidden=count===0;badge.textContent=count>99?'99+':String(count);
    const label=heading.textContent+(count?': '+count:'');toggle.setAttribute('aria-label',label);toggle.title=label;
    popup.setAttribute('aria-label',heading.textContent);list.replaceChildren();
    readAll.hidden=!inbox?.items.length;readAll.disabled=!inbox?.unreadCount;
    const version=generation;
    for(const item of inbox?.items||[]){
      const row=document.createElement('div');row.className='shared-notification-row'+(item.unread?' unread':'');
      const link=document.createElement('a');link.href=destination(item);link.dataset.uiSkip='';
      const name=document.createElement('strong');name.textContent=title(item);const info=document.createElement('span');
      function detail(text,hash){
        if(!text)return;
        if(info.textContent)info.append(document.createTextNode(' · '));
        if(!hash){info.append(document.createTextNode(text));return;}
        const target=document.createElement('a');target.className='entity-link';target.href='/tournament#/'+hash;
        target.dataset.uiSkip='';target.textContent=text;info.append(target);
      }
      const person=item.authorName?{id:item.authorId,name:item.authorName}:item.actor||item.opponent;
      const studio=item.publicationId&&item.teamName?'studio:'+item.publicationId+':'+item.teamName:'';
      detail(item.provider?.name||item.teamName||item.tournament?.name||item.team?.name,studio&&'stats/team/'+encodeURIComponent(studio));
      detail(person?.name,/^[1-9]\d*$/.test(person?.id)&&'players/'+person.id);
      detail(item.excerpt);
      const time=document.createElement('small');time.textContent=window.KTUI.date(item.createdAt,{time:true});link.append(name);
      link.addEventListener('click',async event=>{if(event.button||event.ctrlKey||event.metaKey||event.shiftKey)return;event.preventDefault();if(version!==generation)return;try{if(item.unread)await api('/read',{id:item.id,expectedAccountId:userId});if(version===generation)location.assign(link.href);}catch(error){showError(error,version);}});
      row.append(link,info,time);list.append(row);
    }
    if(inbox&&!inbox.items.length)status.textContent=english()?'No notifications yet':'Пока нет уведомлений';
  }
  function setIdentity(user){
    const nextId=user?.id==null?null:String(user.id);
    if(identityKnown&&nextId===userId)return;
    identityKnown=true;userId=nextId;generation++;
    inbox=null;busy=null;status.textContent='';panel.open=false;panel.hidden=!userId;render();
    if(userId)void refresh();
  }
  function showError(error,version){
    if(version!==generation)return;
    if(error.status===401){setIdentity(null);return;}
    if(error.status===409){status.textContent=english()?'Your account changed. Reload the page.':'Аккаунт изменился. Обновите страницу.';return;}
    status.textContent=error.message;
  }
  async function refresh(){
    if(!userId||document.hidden)return;if(busy)return busy;
    const version=generation;
    const request=(async()=>{try{const result=await api('');if(version!==generation)return;inbox=result;status.textContent='';render();}catch(error){showError(error,version);}})();
    busy=request;
    try{await request;}finally{if(busy===request)busy=null;}
  }
  readAll.addEventListener('click',async()=>{
    if(!inbox||!userId)return;
    const version=generation,through=inbox.generatedAt;readAll.disabled=true;
    try{await api('/read',{through,expectedAccountId:userId});if(version!==generation)return;await busy;if(version===generation)await refresh();}
    catch(error){showError(error,version);if(version===generation)readAll.disabled=false;}
  });
  close.addEventListener('click',()=>{panel.open=false;toggle.focus();});
  backdrop.addEventListener('click',()=>{panel.open=false;});
  KTCompanion.swipeToClose(popup,()=>{panel.open=false;toggle.focus();});
  panel.addEventListener('toggle',()=>{if(panel.open)void refresh();});
  document.addEventListener('click',event=>{if(!panel.contains(event.target))panel.open=false;});
  document.addEventListener('keydown',event=>{if(event.key==='Escape'&&panel.open){panel.open=false;toggle.focus();}});
  window.addEventListener('kt:locale',render);
  window.addEventListener('kt:session',event=>setIdentity(event.detail.user));
  render();
  KTCompanion.ready.then(({user})=>{if(!identityKnown)setIdentity(user);}).catch(()=>{});
  setInterval(()=>void refresh(),30000);window.addEventListener('focus',refresh);
})();
