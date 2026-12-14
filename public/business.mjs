// The local reader has only a headline and RSS excerpt. Leave broader judgement to Dot.
const ai = /\b(?:ai|llms?|gpus?|asic|openai|chatgpt|anthropic|deepseek|nvidia|mistral|xai|tsmc|amd|coreweave|globalfoundries|data cent(?:er|re)s?)\b|artificial intelligence|推理服务|推理合作|人工智能|大模型|算力|英伟达|智能体|具身智能|人形机器人|数据中心|半导体|芯片|智谱|月之暗面|AI(?:硬件|眼镜|公司|初创|企业|模型|芯片|应用|算力|数据中心)/i;
const action = /收购|并购|终止合并|融资|募资|领投|参投|入股|战略投资|股权|招股|递交上市|上市申请|首次公开发行|营收|年化收入|资本开支|资本支出|签下|大额订单|采购合同|供货协议|独家协议|算力合同|长协|量产订单|代工订单|算力采购|研发资助|获批资助|注册成立|新设公司|(?:在沪|上海|在华|北京)注册.{0,10}公司|成立.{0,10}子公司|裁员|离职创业|集体离职|离任|辞职|挖角|\b(?:ipo|acquir(?:e[ds]?|ing)|acquisitions?|merger|buyout|funding|valuation|revenues?|capex|layoffs?|resigns?|subsidiary|contract|supply deal)\b|\b(?:raises?|raised|buys? .+ for) \$\d/i;
const ticker = /盘中|收盘|涨停|跌停|涨跌幅|目标价|荐股|龙虎榜|主力资金|行情复盘|股价(?:上涨|下跌|涨|跌)|市值(?:蒸发|增加)|\b(?:price target|stock picks?|shares? (?:jump|rise|fall|drop|surge)|stocks? to buy)\b/i;

export function businessHeadline(title, context = '') {
  return action.test(title) && !ticker.test(title) && ai.test(title + ' ' + context);
}

export function businessNotes(item) {
  const notes = item.feed?.business;
  const clean = value => typeof value === 'string' ? value.trim().slice(0, 200) : '';
  return { analysis: clean(notes?.analysis), watch: clean(notes?.watch) };
}
