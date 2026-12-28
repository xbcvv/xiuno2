/*
 * 前台轮播图（旧站 a8c5_carousel 升级版）。
 *
 * 结构（服务端 views/banner.tsx 输出）：
 *   .carousel-block[data-count][data-interval]
 *     .carousel-track > .carousel-slide × N
 *     button[data-carousel-prev] / button[data-carousel-next]
 *     .carousel-dots > button[data-carousel-dot=i]
 *
 * 只有一张图时服务端不输出箭头与圆点，这里也拿不到控件，自然退化为静态图。
 * 自动播放间隔取 data-interval（默认 5000ms）；鼠标悬停暂停；页面不可见暂停。
 * 不依赖任何第三方库。
 */
(function () {
  'use strict';

  function setup(root) {
    if (root.getAttribute('data-carousel-ready') === '1') return;
    root.setAttribute('data-carousel-ready', '1');

    var track = root.querySelector('[data-carousel-track]');
    var slides = root.querySelectorAll('.carousel-slide');
    var count = slides.length;
    if (!track || count === 0) return;

    var index = 0;
    var timer = null;
    var interval = parseInt(root.getAttribute('data-interval') || '5000', 10);
    if (!isFinite(interval) || interval < 1500) interval = 5000;

    var dots = root.querySelectorAll('[data-carousel-dot]');

    function render() {
      track.style.transform = 'translateX(' + -index * 100 + '%)';
      for (var i = 0; i < dots.length; i++) {
        var dot = dots[i];
        var active = i === index;
        dot.className = active ? 'carousel-dot active' : 'carousel-dot';
      }
    }

    function go(next) {
      index = ((next % count) + count) % count;
      render();
    }

    function start() {
      stop();
      if (count <= 1) return;
      timer = setInterval(function () {
        go(index + 1);
      }, interval);
    }

    function stop() {
      if (timer !== null) {
        clearInterval(timer);
        timer = null;
      }
    }

    var prev = root.querySelector('[data-carousel-prev]');
    var next = root.querySelector('[data-carousel-next]');
    if (prev) {
      prev.addEventListener('click', function () {
        go(index - 1);
        start();
      });
    }
    if (next) {
      next.addEventListener('click', function () {
        go(index + 1);
        start();
      });
    }
    for (var i = 0; i < dots.length; i++) {
      (function (dot, position) {
        dot.addEventListener('click', function () {
          go(position);
          start();
        });
      })(dots[i], i);
    }

    root.addEventListener('mouseenter', stop);
    root.addEventListener('mouseleave', start);
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) stop();
      else start();
    });

    render();
    start();
  }

  function boot() {
    var blocks = document.querySelectorAll('[data-carousel="1"]');
    for (var i = 0; i < blocks.length; i++) setup(blocks[i]);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }

  window.XiunoCarousel = { boot: boot, setup: setup };
})();
