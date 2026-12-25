import { createApp } from 'vue'
import App from './App.vue'
import router from './router'
import { readSessionAccount } from './services/api'
import { resumeSession, session, sessionAuthEnabled, signOut } from './utils/session'
import './styles.css'

async function start() {
  try {
    resumeSession(await readSessionAccount())
  } catch {
    if (sessionAuthEnabled || session.orderAccountId) signOut()
  }
  createApp(App).use(router).mount('#app')
}

void start()
