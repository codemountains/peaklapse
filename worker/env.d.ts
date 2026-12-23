declare namespace Cloudflare {
  interface GlobalProps {
    mainModule: typeof import('./index')
    durableNamespaces: 'ForecastCache' | 'ForecastBudget'
  }
  interface Env {
    OPEN_METEO_API_KEY?: string
  }
}
