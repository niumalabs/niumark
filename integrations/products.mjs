import { connect, runWithMemory } from '../client.mjs'
// The Rust service owns field selection, scope checks and candidate validation.
export function bridge(route, baseURL = 'http://127.0.0.1:47831') {
  const binding = Object.freeze({ ...route })
  const call = connect(baseURL, binding)
  return {
    propose: (input) => call('product.propose', { input }),
    execute(workId, task, invoke) {
      if (binding.agent !== 'NiuMagi' || binding.origin !== workId) throw new Error('未授权执行此工作')
      return runWithMemory(baseURL, [{ ...binding, invoke }], task)
    },
  }
}
