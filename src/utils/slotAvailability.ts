export type SlotAvailability = {
  availability: 'available' | 'unavailable' | 'unknown'
  availabilityReason?: 'paused' | 'partial' | 'order_conflict'
  bookedCount?: number
}

export function slotAvailabilityLabel(slot?: SlotAvailability) {
  const count = slot?.bookedCount
  const booked = typeof count === 'number' && Number.isSafeInteger(count) && count > 0 ? `已约 ${count} 位` : ''
  if (slot?.availabilityReason === 'paused') return booked ? `暂不接新邀约 · ${booked}` : '暂不接新邀约'
  if (booked) return booked
  if (slot?.availabilityReason === 'order_conflict') return '该时段有预约 · 人数待确认'
  if (slot?.availabilityReason === 'partial') return '仅部分时段有开放档期'
  if (slot?.availability === 'available') return '可约'
  if (slot?.availability === 'unavailable') return '不可约'
  return '待确认'
}
