import { computed, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { UNRESTRICTED_WORKS_CITY, worksSearchCity } from '../data/mock'

export const allCities = '全部城市'
const preferred = ref('')

/** 顶栏和页内筛选共用路由里的城市，切换页面时沿用主动选择的城市。 */
export function useBrowseCity() {
  const route = useRoute()
  const router = useRouter()
  const city = computed(() => {
    if (route.name === 'market') return typeof route.query.city === 'string' && route.query.city ? route.query.city : allCities
    if (route.name === 'discover') {
      return typeof route.query.location === 'string' ? worksSearchCity(route.query.location) || allCities : '西安'
    }
    return preferred.value || '西安'
  })
  const discover = computed(() => ({
    name: 'discover', query: { location: preferred.value === allCities ? UNRESTRICTED_WORKS_CITY : preferred.value || undefined }
  }))
  const market = computed(() => ({
    name: 'market', query: { city: preferred.value === allCities ? undefined : preferred.value || undefined }
  }))

  function rememberCity(value: string) {
    preferred.value = value
  }

  function selectCity(value: string) {
    rememberCity(value)
    if (city.value === value) return
    if (route.name === 'market') {
      void router.replace({ name: 'market', query: { ...route.query, city: value === allCities ? undefined : value } })
    } else if (route.name === 'discover') {
      void router.push({ name: 'discover', query: {
        ...route.query, location: value === allCities ? UNRESTRICTED_WORKS_CITY : value,
        district: undefined, districts: undefined
      } })
    }
  }
  return { city, selectCity, rememberCity, discover, market }
}
