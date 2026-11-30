type SubscriptionPlan = {
  id: string;
  name: string;
  price: string;
  summary: string;
  companies: string;
  channels: string;
  featured?: boolean;
};

export const subscriptionPlans: readonly SubscriptionPlan[] = [
  {
    id: "starter",
    name: "Starter",
    price: "PKR 2,999",
    summary: "For one company getting started.",
    companies: "1 company",
    channels: "Up to 2 connected channels",
  },
  {
    id: "growth",
    name: "Growth",
    price: "PKR 5,999",
    summary: "For teams managing more than one company.",
    companies: "2 companies",
    channels: "Up to 2 connected channels",
    featured: true,
  },
  {
    id: "scale",
    name: "Scale",
    price: "PKR 9,999",
    summary: "For growing multi-company operations.",
    companies: "3 companies",
    channels: "Up to 3 connected channels",
  },
  {
    id: "business",
    name: "Business",
    price: "From PKR 19,999",
    summary: "For larger operations that need room to grow.",
    companies: "Unlimited companies",
    channels: "Unlimited connected channels",
  },
];

export function getSubscriptionPlan(id: string | null) {
  return subscriptionPlans.find((plan) => plan.id === id) ?? null;
}
