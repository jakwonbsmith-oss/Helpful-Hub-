export const FIELDS = {
  setWeatherLocation: { location: { maxLength: 120, required: true } },
  setStockSymbol: { symbol: { maxLength: 12, required: true } },
  addStockAlert: { targetPrice: { min: 0.01, required: true } },
  addListItem: { text: { maxLength: 120, required: true } },
  addList: { name: { maxLength: 60, required: true } },
  setTipJarUrl: { url: { maxLength: 500 } },
  setContactEmail: { contactEmail: { maxLength: 200 } },
  setHouseholdName: { name: { maxLength: 60, required: true } },
  createInvite: {
    inviteeName: { maxLength: 60 },
    inviteeEmail: { maxLength: 200 },
  },
  addMember: { name: { maxLength: 40, required: true } },
  addEvent: {
    title: { maxLength: 120, required: true },
    notes: { maxLength: 300 },
  },
  addChore: {
    title: { maxLength: 120, required: true },
    recurrenceIntervalDays: { min: 2, max: 365 },
  },
  setMeal: { dish: { maxLength: 120, required: true } },
  addExpense: { label: { maxLength: 120, required: true } },
  addBill: { name: { maxLength: 120, required: true } },
  addVehicle: {
    name: { maxLength: 80, required: true },
    make: { maxLength: 40 },
    model: { maxLength: 40 },
    notes: { maxLength: 300 },
  },
  addAutoTask: {
    title: { maxLength: 120, required: true },
    notes: { maxLength: 300 },
  },
  joinWithInvite: {
    code: { maxLength: 20, required: true },
    name: { minLength: 2, maxLength: 60, required: true },
    email: { maxLength: 200, required: true },
    password: { minLength: 8, maxLength: 200, required: true },
  },
  registerAccount: {
    name: { minLength: 2, maxLength: 60, required: true },
    email: { maxLength: 200, required: true },
    password: { minLength: 8, maxLength: 200, required: true },
  },
  requestPasswordReset: {
    email: { maxLength: 200, required: true },
  },
  requestEmailVerification: {
    email: { maxLength: 200, required: true },
  },
  verifyEmailCode: {
    email: { maxLength: 200, required: true },
    code: { maxLength: 6, required: true },
  },
  resetPassword: {
    email: { maxLength: 200, required: true },
    code: { maxLength: 6, required: true },
    newPassword: { minLength: 8, maxLength: 200, required: true },
  },
} as const;
