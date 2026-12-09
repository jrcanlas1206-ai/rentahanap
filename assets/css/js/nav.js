/* Rentahanap — mobile navigation toggle (progressive enhancement) */
(function(){
  var btn=document.getElementById('navToggle'),nav=document.getElementById('siteNav');
  if(!btn||!nav)return;
  function set(open){nav.classList.toggle('open',open);btn.setAttribute('aria-expanded',open);btn.setAttribute('aria-label',open?'Close menu':'Open menu')}
  btn.addEventListener('click',function(){set(!nav.classList.contains('open'))});
  nav.addEventListener('click',function(e){if(e.target.closest('a'))set(false)});
  document.addEventListener('keydown',function(e){if(e.key==='Escape'&&nav.classList.contains('open')){set(false);btn.focus()}});
  window.matchMedia('(min-width:821px)').addEventListener('change',function(m){if(m.matches)set(false)});
})();