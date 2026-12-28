import type { PaySheet } from '../api/billing'

// Razorpay's own payment sheet. Card and UPI details are typed into theirs, never ours.

interface Options {
  key: string
  subscription_id: string
  name: string
  description: string
  theme: { color: string }
  handler: () => void
  modal: { ondismiss: () => void }
}
type Checkout = new (options: Options) => { open: () => void }

function load(): Promise<Checkout> {
  const there = () => (window as { Razorpay?: Checkout }).Razorpay
  if (there()) return Promise.resolve(there()!)
  return new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.src = 'https://checkout.razorpay.com/v1/checkout.js'
    script.onload = () => (there() ? resolve(there()!) : reject(new Error('missing')))
    script.onerror = () => {
      script.remove()
      reject(new Error('blocked'))
    }
    document.head.appendChild(script)
  })
}

/** True once the person has approved the payment, false if they closed the sheet. */
export async function openPaySheet(sheet: PaySheet, description: string): Promise<boolean> {
  const Razorpay = await load()
  return new Promise((resolve) => {
    new Razorpay({
      key: sheet.key,
      subscription_id: sheet.subscription_id,
      name: 'MyConfía',
      description,
      theme: { color: '#d9622b' },
      handler: () => resolve(true),
      modal: { ondismiss: () => resolve(false) },
    }).open()
  })
}
