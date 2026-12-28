/*
 * 回到顶部按钮。
 *
 * 页面滚动超过一屏的一半时在右下角淡入，点击平滑滚回顶部。
 * 服务端在 Layout 里输出一个空的 <a id="back-to-top">；本脚本负责显示/隐藏与点击。
 * 不依赖任何第三方库，也不改页面其它交互。
 */
(function () {
  'use strict';

  function boot() {
    var btn = document.getElementById('back-to-top');
    if (!btn) return;

    var threshold = 400;

    function update() {
      var top = window.pageYOffset || document.documentElement.scrollTop || 0;
      if (top > threshold) {
        btn.classList.add('show');
      } else {
        btn.classList.remove('show');
      }
    }

    btn.addEventListener('click', function (event) {
      event.preventDefault();
      try {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      } catch (error) {
        window.scrollTo(0, 0);
      }
    });

    window.addEventListener('scroll', update, { passive: true });
    update();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
