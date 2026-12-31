import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import "@niumalabs/ui/theme.css"
import { App } from "./app/App"

// Revalidate after browser back/forward cache restoration.
window.addEventListener("pageshow", (e) => {
  if (e.persisted) location.reload()
})
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
