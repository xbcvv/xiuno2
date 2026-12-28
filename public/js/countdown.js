/*
 * 人生倒计时（照搬旧站 fox_countdown 插件算法，去掉 jQuery 依赖）
 *
 * 生日从 #birthday 的 value 读取（格式 YYYY-MM-DD），由服务端按设置注入；
 * 缺失或非法时不渲染任何数字，避免显示假数据。
 */
(function () {
  'use strict';

  var root = document.getElementById('fox_countdown');
  var input = document.getElementById('birthday');
  if (!root || !input) return;

  var birthday = new Date(input.value);
  if (isNaN(birthday.getTime())) return;

  function setText(selector, text) {
    var el = root.querySelector(selector);
    if (el) el.textContent = text;
  }

  function setBar(selector, percent) {
    var inner = root.querySelector(selector + ' .progress-inner');
    if (inner) inner.style.width = percent + '%';
    var label = root.querySelector(selector + ' .progress-percentage');
    if (label) label.textContent = percent + '%';
  }

  function render() {
    var now = Date.now();
    var todayStart = new Date(new Date().toLocaleDateString()).getTime();

    // 今天
    var todayHours = (now - todayStart) / 1000 / 60 / 60;
    var todayPercent = (todayHours / 24) * 100;
    setText('.day .title span', String(Math.floor(todayHours)));
    setBar('.day', Math.floor(todayPercent));

    // 本周（周一为一周起点，旧站用 0→7 的映射）
    var weekMap = { 0: 7, 1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6 };
    var weekDay = weekMap[new Date().getDay()];
    var weekPercent = (weekDay / 7) * 100;
    setText('.week .title span', String(weekDay));
    setBar('.week', Math.floor(weekPercent));

    // 本月
    var date = new Date();
    var day = date.getDate();
    var monthDays = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
    setText('.month .title span', String(day));
    setBar('.month', Math.floor((day / monthDays) * 100));

    // 本年
    var month = date.getMonth() + 1;
    setText('.year .title span', String(month));
    setBar('.year', Math.floor((month / 12) * 100));

    // 年龄（假设寿命 100 岁）
    var ageDate = new Date(now - birthday.getTime());
    var ageYears = Math.abs(ageDate.getUTCFullYear() - 1970);
    var ageDays = Math.floor((now - birthday.getTime()) / (1000 * 60 * 60 * 24)) % 365;
    var ageHours = Math.floor((now - birthday.getTime()) / (1000 * 60 * 60)) % 24;

    var ageSpans = root.querySelectorAll('.age .title span');
    if (ageSpans[0]) ageSpans[0].textContent = String(ageYears);
    if (ageSpans[1]) ageSpans[1].textContent = String(ageDays);
    if (ageSpans[2]) ageSpans[2].textContent = String(ageHours);
    setBar('.age', Math.floor((ageYears / 100) * 100));
  }

  render();
  setInterval(render, 60 * 1000);
})();
