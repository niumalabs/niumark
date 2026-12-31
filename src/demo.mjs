// Synthetic fixtures only. All writes use the same paths as an actual client.
export function seed(library, key) {
  const owner = (name, data) => library.call(key, name, data);
  const project = name => owner('project.create', {name}).id;
  const projectId = project('星河科技');
  const route = {projectId,agent:'Claude',model:'Claude Sonnet',channel:'企业专线'};
  const claude = owner('grant.create', {...route,trust:'internal',access:'contribute'}).secret;
  owner('grant.create',{projectId,agent:'Codex',model:'GPT-5',channel:'内部网关',trust:'internal',access:'contribute'});
  owner('grant.create',{projectId,agent:'网页助手',model:'通用模型',channel:'开放平台',trust:'external'});
  const manual = (kind,title,content,visibility = 'internal') => owner('memory.create',{projectId,kind,title,content,visibility});
  const propose = (kind,title,content) => library.call(claude,'memory.propose',{...route,kind,title,content});
  const confirm = item => owner('memory.confirm',{...item,projectId});
  manual('experience','故障复盘的记录顺序','先写影响范围和恢复时间，再整理故障时间线、根因和改进措施。为每一项改进指定负责人和复核日期。');
  manual('project','试点环境与上线范围','首批在测试环境验证服务连续性，生产切换需客户另行确认。保留原配置以便回退。');
  manual('profile','技术文档的写作偏好','使用简体中文，第一次出现专业缩写时写明全称。用表格比较方案，避免重复解释。','external');
  manual('project','项目周会与沟通节奏','每周三下午同步本周进展。会前汇总需要客户确认的事项，会后发出决策清单。');
  confirm(propose('experience','验收指标的制定方法','每项指标写清测量条件、目标值、实际结果与证据位置。涉及并发性能时，同时记录请求量和响应时间分位数。'));
  manual('profile','会议纪要的整理习惯','优先列出行动项、负责人和截止日期，再简述讨论过程。');
  confirm(propose('project','一期架构分析结论','已完成现网架构分析。节点之间的依赖与数据迁移窗口是下一轮评审重点，需与客户确认。'));
  const item = confirm(propose('project','客户汇报方案','汇报先展示结论，再展开架构分析。'));
  owner('memory.update',{projectId,id:item.id,version:item.version,title:'客户汇报方案与呈现原则',content:'客户汇报控制在一页，优先展示结论和待决策事项。\n\n先用一句话说明当前进展，再列出需要客户拍板的事项。每项附上建议选项和影响，架构分析细节留在附录。\n\n客户评审时间有限，单页内容应当支持直接讨论和决策。'});
  library.call(claude,'handoff.save',{...route,title:'客户汇报方案',content:'已完成架构分析。\n待完成风险清单和验收标准。\n下一步补充风险及验收指标，再整理一页汇报。'});
  propose('project','下一轮方案评审范围','下一轮先评审迁移风险，再确认试点时间。');
  propose('experience','性能测试的样本留存','保留原始采样记录和时间戳，便于复测。');
  const another = project('云帆制造');
  owner('memory.create',{projectId:another,kind:'project',title:'产线改造计划',content:'云帆制造将在下次例会上确认第二条产线的停机时间。'});
  project('个人工作');
}
