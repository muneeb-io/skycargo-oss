import { can } from './src/lib/cargo/constants'
console.log('AGENT booking.create =', can('AGENT', 'booking.create'))
console.log('MANAGEMENT awb.create =', can('MANAGEMENT', 'awb.create'))
console.log('MANAGEMENT awb.read =', can('MANAGEMENT', 'awb.read'))
console.log('AIRLINE_STAFF bookinghouse.create =', can('AIRLINE_STAFF', 'bookinghouse.create'))
console.log('GUEST shipment.track =', can('GUEST', 'shipment.track'))
