export const topics = [
  {
    id: 'binary-search', split: 'development',
    en: ['binary search', 'Binary search requires a sorted array.', 'Binary search works on any unsorted array.'],
    zh: ['二分查找', '使用二分查找前，必须先将数组排好序。', '二分查找可以直接用于任意无序数组。'],
  },
  {
    id: 'cache', split: 'development',
    en: ['time-based cache expiry', 'An expired entry must be refreshed before it is served.', 'An expired entry can be served without refreshing it.'],
    zh: ['按时间失效的缓存', '缓存条目过期后，必须先刷新再返回。', '缓存条目过期后，可以直接返回而无需刷新。'],
  },
  {
    id: 'inclusive-range', split: 'development',
    en: ['inclusive ranges', 'An inclusive range includes both endpoints.', 'An inclusive range excludes both endpoints.'],
    zh: ['闭区间', '闭区间包含左侧端点，也包含右侧端点。', '闭区间只包含内部的数值，不包含两个端点。'],
  },
  {
    id: 'parallel', split: 'development',
    en: ['parallel branches', 'Parallel branches in this circuit have the same voltage.', 'Parallel branches in this circuit must carry the same current.'],
    zh: ['并联支路', '该电路各并联支路的电压相同。', '该电路各并联支路的电流一定相同。'],
  },
  {
    id: 'inventory', split: 'development',
    en: ['inventory adjustments', 'Returned goods enter available stock after inspection.', 'Returned goods enter available stock before inspection.'],
    zh: ['库存调整', '退货须在验收之后计入可用库存。', '退货须在验收之前计入可用库存。'],
  },
  {
    id: 'median', split: 'development',
    en: ['the median', 'The median of an odd number of sorted values is the middle value.', 'The median of an odd number of sorted values is the largest value.'],
    zh: ['中位数', '奇数个数值排序后，中位数是居中的数值。', '奇数个数值排序后，中位数是最大的数值。'],
  },
  {
    id: 'admission', split: 'development',
    en: ['this event’s admission policy', 'Admission after noon requires a reserved ticket.', 'Admission after noon is open to anyone without a ticket.'],
    zh: ['该活动的入场规则', '中午之后参加该活动，入场时必须出示预约票。', '中午之后任何人都可以免票入场。'],
  },
  {
    id: 'privacy', split: 'development',
    en: ['this survey’s publication policy', 'Only aggregate survey results can be published.', 'Individual survey answers can be published.'],
    zh: ['该问卷的发布规则', '只可以发布汇总后的问卷结果。', '可以发布个人的问卷答案。'],
  },
  {
    id: 'threshold', split: 'held-out',
    en: ['the inspection threshold', 'A quantity of exactly ten triggers inspection.', 'Only quantities above ten trigger inspection.'],
    zh: ['检查阈值', '数量恰好为十时也会触发检查。', '只有数量超过十才会触发检查。'],
  },
  {
    id: 'return-policy', split: 'held-out',
    en: ['this store’s return policy', 'A return must be requested within fourteen days of delivery.', 'A return must be requested within fourteen days of purchase.'],
    zh: ['该商店的退货规则', '从签收之日起十四天内须提出退货申请。', '从购买之日起十四天内须提出退货申请。'],
  },
];
