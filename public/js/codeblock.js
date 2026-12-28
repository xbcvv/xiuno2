/*
 * 代码块增强（替代旧站 xn_syntax_hightlighter 的 SyntaxHighlighter 3.x）。
 *
 * 服务端已经把每个 <pre> 包成：
 *   <div class="codeblock" data-lang="php">
 *     <div class="codeblock-bar"><span class="codeblock-lang">PHP</span>
 *       <button class="codeblock-copy" data-copy>复制</button></div>
 *     <pre class="code-raw lang-php"><code class="language-php">…</code></pre>
 *   </div>
 *
 * 本脚本负责两件事：
 * 1) 逐行 token 着色：按语言选择词法器，把代码转成 <span class="tok-*"> 序列；
 *    遇到不认识的构造就原样输出，永不抛错、不吞字符。
 * 2) 复制按钮：优先 navigator.clipboard，失败退回 textarea + execCommand。
 *
 * 只处理页面里已有的 .codeblock；用 MutationObserver 处理翻页/异步插入的新块。
 * 样式在 /static/css/syntax.css。
 */
(function () {
  'use strict';

  // ---------- 词法着色（轻量实现，覆盖常见语言） ----------

  /** 关键字表（小写比较） */
  var KEYWORDS = {
    general: ['if', 'else', 'elseif', 'for', 'foreach', 'while', 'do', 'switch', 'case', 'default',
      'break', 'continue', 'return', 'function', 'class', 'interface', 'struct', 'enum', 'var', 'let',
      'const', 'new', 'delete', 'this', 'self', 'super', 'extends', 'implements', 'import', 'export',
      'from', 'as', 'try', 'catch', 'finally', 'throw', 'throwable', 'typeof', 'instanceof', 'in',
      'of', 'void', 'yield', 'await', 'async', 'static', 'public', 'private', 'protected', 'abstract',
      'final', 'readonly', 'namespace', 'use', 'goto', 'and', 'or', 'not', 'is', 'lambda', 'def',
      'elif', 'pass', 'with', 'print', 'true', 'false', 'null', 'nil', 'undefined', 'None', 'True',
      'False', 'package', 'func', 'defer', 'go', 'chan', 'select', 'map', 'range', 'fn', 'impl',
      'trait', 'pub', 'mod', 'match', 'loop', 'unsafe', 'extern', 'virtual', 'override', 'operator',
      'template', 'typename', 'using', 'auto', 'register', 'volatile', 'sizeof', 'typedef', 'union',
      'where', 'yield', 'move', 'ref', 'mut', 'then', 'end', 'begin', 'elsif', 'unless', 'until'],
    types: ['int', 'float', 'double', 'char', 'long', 'short', 'byte', 'boolean', 'bool', 'string',
      'array', 'object', 'number', 'bigint', 'symbol', 'any', 'unknown', 'never', 'void', 'str',
      'list', 'dict', 'tuple', 'set', 'Optional', 'boolean', 'usize', 'i32', 'i64', 'u8', 'u32',
      'u64', 'f32', 'f64', 'size_t', 'uint', 'uint32_t', 'uint64_t', 'int32_t', 'int64_t'],
    literals: ['true', 'false', 'null', 'nil', 'None', 'True', 'False', 'undefined', 'NaN', 'Infinity']
  };

  /** 仅在特定语言族里才算关键字的词（避免与同名方法冲突，如 JS 的 arr.map） */
  var FAMILY_KEYWORDS = {
    c: ['map', 'case', 'default', 'struct', 'impl', 'fn', 'let', 'mut', 'pub', 'use', 'extern', 'trait',
      'unsafe', 'where', 'move', 'ref', 'match', 'loop', 'type', 'enum', 'const', 'static', 'defer',
      'chan', 'select', 'goto', 'namespace', 'template', 'typename', 'operator', 'virtual', 'override'],
    php: ['echo', 'print', 'isset', 'unset', 'empty', 'list', 'array', 'global', 'endif', 'endforeach',
      'elseif', 'include', 'require', 'instanceof', 'clone', 'insteadof'],
    py: ['def', 'elif', 'lambda', 'pass', 'raise', 'except', 'global', 'nonlocal', 'assert', 'del',
      'is', 'in', 'not', 'and', 'or', 'with', 'yield', 'async', 'await'],
    sh: ['fi', 'done', 'esac', 'then', 'else', 'elif', 'until', 'function', 'local', 'export'],
    sql: ['select', 'from', 'where', 'insert', 'update', 'delete', 'join', 'left', 'right', 'inner',
      'outer', 'on', 'group', 'order', 'by', 'limit', 'offset', 'having', 'union', 'as', 'distinct',
      'create', 'table', 'index', 'drop', 'alter', 'add', 'primary', 'key', 'foreign', 'references',
      'values', 'set', 'into', 'case', 'when', 'then', 'else', 'end', 'and', 'or', 'not', 'null']
  };

  /** 语言族：决定用哪套词法器 */
  var LANG_FAMILY = {
    javascript: 'js', typescript: 'js', jsx: 'js', tsx: 'js', json: 'json',
    php: 'php', html: 'html', xml: 'html', css: 'css', scss: 'css', less: 'css',
    python: 'py', java: 'c', kotlin: 'c', swift: 'c', c: 'c', cpp: 'c', csharp: 'c',
    go: 'c', rust: 'c', sql: 'sql', shell: 'sh', bash: 'sh', zsh: 'sh', powershell: 'sh',
    yaml: 'yaml', yml: 'yaml', toml: 'conf', ini: 'conf', nginx: 'conf', conf: 'conf',
    dockerfile: 'sh', lua: 'c', ruby: 'c', perl: 'c', r: 'c', matlab: 'c', vb: 'c', asm: 'c',
    diff: 'diff', patch: 'diff', makefile: 'conf', markdown: 'text', md: 'text', text: 'text'
  };

  function esc(s) {
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  /**
   * 与常见方法名撞名的词：只在指定语言族里当关键字。
   * 例如 `items.map`（JS）不应着色成关键字，但 Go/Rust 的 `map[...]` 要着色。
   */
  var CONTEXTUAL_ONLY = {
    map: ['c', 'php'],
    list: ['php', 'py'],
    array: ['php'],
    empty: ['php'],
    isset: ['php'],
    unset: ['php'],
    clone: ['php'],
    print: ['py', 'php'],
    end: ['ruby', 'sql', 'sh'],
    begin: ['ruby'],
    case: ['c', 'sql', 'sh'],
    default: ['c'],
    key: ['sql'],
    set: ['sql', 'php'],
    values: ['sql'],
    match: ['c'],
    type: ['c', 'sql'],
    select: ['sql', 'sh'],
    in: ['py', 'sql'],
    is: ['py'],
    not: ['py', 'sql'],
    and: ['py', 'sql'],
    or: ['py', 'sql'],
    pass: ['py'],
    del: ['py'],
    with: ['py']
  };

  /** 该词在此语言族里是否关键字 */
  function isKeyword(lower, family) {
    var only = CONTEXTUAL_ONLY[lower];
    if (only && only.indexOf(family) === -1) return false;
    var extra = FAMILY_KEYWORDS[family];
    if (extra && extra.indexOf(lower) !== -1) return true;
    return KEYWORDS.general.indexOf(lower) !== -1;
  }

  function isWordStart(ch) {
    return /[A-Za-z_$\u00c0-\u024f]/.test(ch);
  }
  function isWordChar(ch) {
    return /[A-Za-z0-9_$\u00c0-\u024f]/.test(ch);
  }

  /** 通用 token 化：注释、字符串、数字、标识符、正则（js）、符号 */
  function tokenize(code, family) {
    var out = [];
    var i = 0;
    var n = code.length;
    // `#` 作为行注释的语言（css 的 # 是颜色/ID，单独排除）
    var hasHashComment = family === 'php' || family === 'py' || family === 'sh' ||
      family === 'yaml' || family === 'conf' || family === 'ruby';

    while (i < n) {
      var ch = code[i];

      // 行注释
      if (ch === '/' && code[i + 1] === '/' && family !== 'py' && family !== 'sh') {
        var endLine = code.indexOf('\n', i);
        if (endLine === -1) endLine = n;
        out.push(['comments', code.slice(i, endLine)]);
        i = endLine;
        continue;
      }
      if (ch === '/' && code[i + 1] === '*' && family !== 'py' && family !== 'sh') {
        var endBlock = code.indexOf('*/', i + 2);
        endBlock = endBlock === -1 ? n : endBlock + 2;
        out.push(['comments', code.slice(i, endBlock)]);
        i = endBlock;
        continue;
      }
      if (ch === '#' && hasHashComment) {
        // CSS 的 # 是颜色/ID 选择器，不当注释
        if (!(family === 'css' && /^#[0-9a-fA-F]{3,8}/.test(code.slice(i, i + 9)))) {
          var endHash = code.indexOf('\n', i);
          if (endHash === -1) endHash = n;
          out.push(['comments', code.slice(i, endHash)]);
          i = endHash;
          continue;
        }
      }
      // Python 三引号
      if (family === 'py' && (code.slice(i, i + 3) === '"""' || code.slice(i, i + 3) === "'''")) {
        var q3 = code.slice(i, i + 3);
        var e3 = code.indexOf(q3, i + 3);
        e3 = e3 === -1 ? n : e3 + 3;
        out.push(['string', code.slice(i, e3)]);
        i = e3;
        continue;
      }
      // Shell：`$` 后的 {var} / (cmd) / 普通变量名不参与着色，避免误判（AUD-035）
      if (family === 'sh' && ch === '$') {
        var dollar = /^\$\{[^}]*\}|^\$\([^)]*\)|^\$[A-Za-z_][A-Za-z0-9_]*/.exec(code.slice(i, i + 200));
        if (dollar) {
          out.push(['variable', dollar[0]]);
          i += dollar[0].length;
          continue;
        }
      }
      // 字符串（shell 的双引号里允许 ${}，这里不递归，整体算字符串即可）
      if (ch === '"' || ch === "'" || (ch === '`' && (family === 'js' || family === 'sh'))) {
        var quote = ch;
        var j = i + 1;
        while (j < n) {
          if (code[j] === '\\') { j += 2; continue; }
          if (code[j] === quote) { j += 1; break; }
          if (code[j] === '\n' && quote !== '`') break;
          j += 1;
        }
        out.push(['string', code.slice(i, j)]);
        i = j;
        continue;
      }
      // 数字
      if (/[0-9]/.test(ch)) {
        var k = i + 1;
        while (k < n && /[0-9a-fA-FxXoObB_.]/.test(code[k])) k += 1;
        out.push(['number', code.slice(i, k)]);
        i = k;
        continue;
      }
      // 标识符 / 关键字
      if (isWordStart(ch)) {
        var w = i + 1;
        while (w < n && isWordChar(code[w])) w += 1;
        var word = code.slice(i, w);
        var lower = word.toLowerCase();
        var kind = 'plain';
        if (KEYWORDS.literals.indexOf(word) !== -1 || KEYWORDS.literals.indexOf(lower) !== -1) kind = 'constant';
        else if (isKeyword(lower, family)) kind = 'keyword';
        else if (KEYWORDS.types.indexOf(lower) !== -1) kind = 'type';
        // 函数调用：后面紧跟 ( 且前面不是空白
        if (kind === 'plain' && code[w] === '(') kind = 'function';
        // PHP 变量
        if (family === 'php' && ch === '$') kind = 'variable';
        out.push([kind, word]);
        i = w;
        continue;
      }
      // 其他字符原样
      var last = out.length - 1;
      if (last >= 0 && out[last][0] === 'plain') out[last][1] += ch;
      else out.push(['plain', ch]);
      i += 1;
    }
    return out;
  }

  function colorize(code, lang) {
    var family = LANG_FAMILY[lang] || 'text';
    if (family === 'text') return null;
    var tokens = tokenize(code, family);
    var html = '';
    for (var t = 0; t < tokens.length; t += 1) {
      var kind = tokens[t][0];
      var text = esc(tokens[t][1]);
      if (kind === 'plain' || kind === '') html += text;
      else html += '<span class="tok-' + kind + '">' + text + '</span>';
    }
    return html;
  }

  // ---------- 复制 ----------

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).then(function () { return true; }, function () { return fallbackCopy(text); });
    }
    return Promise.resolve(fallbackCopy(text));
  }

  function fallbackCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    document.body.removeChild(ta);
    return ok;
  }

  function flash(button, ok) {
    var original = button.getAttribute('data-original-text') || button.textContent || '复制';
    button.setAttribute('data-original-text', original);
    button.textContent = ok ? '已复制' : '复制失败';
    button.classList.add(ok ? 'is-copied' : 'is-failed');
    setTimeout(function () {
      button.textContent = original;
      button.classList.remove('is-copied', 'is-failed');
    }, 1500);
  }

  // ---------- 初始化 ----------

  function setupCodeBlock(block) {
    if (block.getAttribute('data-codeblock-ready') === '1') return;
    block.setAttribute('data-codeblock-ready', '1');

    var lang = (block.getAttribute('data-lang') || 'text').toLowerCase();
    var codeEl = block.querySelector('pre code');
    if (codeEl && block.getAttribute('data-colored') !== '1') {
      var raw = codeEl.textContent || '';
      var colored = null;
      try {
        colored = colorize(raw, lang);
      } catch (e) {
        colored = null;
        if (window.console && console.warn) console.warn('[codeblock] 着色失败', lang, e);
      }
      if (colored !== null) {
        codeEl.innerHTML = colored;
        block.setAttribute('data-colored', '1');
      }
    }

    var copyBtn = block.querySelector('.codeblock-copy');
    if (copyBtn && copyBtn.getAttribute('data-copy-ready') !== '1') {
      copyBtn.setAttribute('data-copy-ready', '1');
      copyBtn.addEventListener('click', function (event) {
        event.preventDefault();
        var text = codeEl ? (codeEl.textContent || '') : '';
        copyText(text).then(function (ok) { flash(copyBtn, ok); });
      });
    }
  }

  function setupAll(root) {
    var blocks = (root || document).querySelectorAll('.codeblock');
    for (var i = 0; i < blocks.length; i += 1) setupCodeBlock(blocks[i]);
  }

  // 行内 [copy] 按钮
  function setupCopyButtons(root) {
    var buttons = (root || document).querySelectorAll('[data-copy]');
    for (var i = 0; i < buttons.length; i += 1) {
      var btn = buttons[i];
      if (btn.getAttribute('data-copy-ready') === '1') continue;
      if (btn.classList.contains('codeblock-copy')) continue;
      btn.setAttribute('data-copy-ready', '1');
      btn.addEventListener('click', function (event) {
        event.preventDefault();
        var self = event.currentTarget;
        var text = self.getAttribute('data-copy-text') || '';
        copyText(text).then(function (ok) { flash(self, ok); });
      });
    }
  }

  function boot() {
    setupAll(document);
    setupCopyButtons(document);
    bootTabs();
    if (typeof MutationObserver !== 'undefined' && document.body) {
      var observer = new MutationObserver(function (mutations) {
        for (var m = 0; m < mutations.length; m += 1) {
          var added = mutations[m].addedNodes;
          for (var a = 0; a < added.length; a += 1) {
            var node = added[a];
            if (node.nodeType !== 1) continue;
            if (node.classList && node.classList.contains('codeblock')) setupCodeBlock(node);
            else {
              if (node.querySelectorAll) setupAll(node);
              setupCopyButtons(node);
              setupTabs(node);
            }
          }
        }
      });
      observer.observe(document.body, { childList: true, subtree: true });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }

  // ---------- 标签页（[tabs] 短代码；页面不加载 Bootstrap JS，这里用原生实现） ----------

  function activateTab(link) {
    var group = link.closest('.nav-tabs');
    if (!group) return;
    var container = group.parentNode;
    var links = group.querySelectorAll('.nav-link[data-toggle="tab"], .nav-link[href^="#"]');
    for (var i = 0; i < links.length; i += 1) links[i].classList.remove('active');
    link.classList.add('active');
    var targetId = (link.getAttribute('href') || '').replace(/^#/, '');
    var panes = container.querySelectorAll('.tab-pane');
    for (var j = 0; j < panes.length; j += 1) panes[j].classList.remove('active', 'show');
    var target = targetId ? document.getElementById(targetId) : null;
    if (target) target.classList.add('active', 'show');
  }

  function setupTabs(root) {
    var links = (root || document).querySelectorAll('.nav-tabs .nav-link');
    for (var i = 0; i < links.length; i += 1) {
      var link = links[i];
      if (link.getAttribute('data-tab-ready') === '1') continue;
      link.setAttribute('data-tab-ready', '1');
      link.addEventListener('click', function (event) {
        event.preventDefault();
        activateTab(event.currentTarget);
      });
    }
  }

  function bootTabs() {
    setupTabs(document);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootTabs);
  } else {
    bootTabs();
  }

  // 暴露给测试/调试
  window.XiunoCodeBlock = { colorize: colorize, tokenize: tokenize };
})();
