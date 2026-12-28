/**
 * 脱敏样本：3 条自行改写的 HTML 富文本帖子（doctype=0）。
 *
 * 用途：没有 data/fixtures/posts.json 的环境也能跑通渲染测试。
 * 来源：按旧帖的典型结构（正文段落 + 上传图片 + 外链 + iframe + 代码块）
 * 手工改写，**不包含任何用户真实内容**；手机号统一写成 `138****0000`。
 */

export interface SamplePost {
  /** 帖子编号（脱敏样本，非真实 pid） */
  pid: number;
  /** 正文格式，旧站 98 帖全部为 0 */
  doctype: number;
  /** 正文 HTML */
  message: string;
}

export const SAMPLE_POSTS: readonly SamplePost[] = [
  {
    pid: 9001,
    doctype: 0,
    message:
      '<p style="text-align: center; color: #191919; font-family: Arial, sans-serif;">这是一条改写后的样本帖，正文里带一张上传图片。</p>\r\n' +
      '<p><img src="upload/attach/202401/1_DEMO0001.jpeg" width="372" height="240" /></p>\r\n' +
      '<p>手机号 138****0000，仅作占位展示。</p>',
  },
  {
    pid: 9002,
    doctype: 0,
    message:
      '<p><span style="font-weight: bold;">步骤一：</span>先检查目录，再执行命令。</p>\r\n' +
      '<p><iframe src="https://example.com/embed/demo" width="560" height="314" allowfullscreen="allowfullscreen"></iframe></p>\r\n' +
      '<p>参考链接：<a href="https://example.com/docs/demo" target="_blank" rel="noopener">示例文档</a></p>\r\n' +
      '<p><img src="upload/attach/202402/2_DEMO0002.png" alt="示意图" /></p>\r\n' +
      '<p>联系方式：138****0000。</p>',
  },
  {
    pid: 9003,
    doctype: 0,
    message:
      '<h3 class="post-title">代码块与列表</h3>\r\n' +
      '<div class="code-block"><pre class="language-markup"><code>00 2 * * * /usr/local/bin/demo-job --run</code></pre></div>\r\n' +
      '<ul>\r\n<li>条目一</li>\r\n<li>条目二</li>\r\n</ul>\r\n' +
      '<p><img src="img/demo/logo.png" width="120" height="120" /></p>\r\n' +
      '<p>手机号：138****0000。</p>',
  },
];
