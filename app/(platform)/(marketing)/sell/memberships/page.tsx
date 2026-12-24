import type { Metadata } from "next";
import {
  exampleClub, MemberAccountVisual, MemberListVisual, MemberMoveVisual, MembershipPlansVisual, PaidThroughVisual, RenewalVisual,
} from "@/components/marketing/digital-visuals";
import { MembersPostExample } from "@/components/marketing/members-post";
import { SellPage } from "@/components/marketing/sell-page";
import { StoreTypePhoto } from "@/components/marketing/store-type-photo";
import { ChecklistVisual } from "@/components/marketing/store-visuals";
import { HeroPhoto, type Step } from "@/components/marketing/tour";

export const metadata: Metadata = {
  title: "Sell paid memberships with Markii",
  description: "Charge once, monthly or yearly for lessons, programs or a private blog. Start from scratch or bring existing members with you, step by step.",
};

const { store, name } = exampleClub;

const firstStore: Step[] = [
  {
    title: "Choose what members pay",
    visual: <MembershipPlansVisual />,
    body: `${store} has one membership, ${name}, sold two ways: monthly, or yearly for less. You can also charge once, for a set number of days or for good.`,
  },
  {
    title: "Put something behind it",
    visual: <MembersPostExample store={store} club={name} photo={<StoreTypePhoto type="memberships" />} />,
    body: "Mark a blog post or page as members only. Everyone else sees the title, a short introduction you write and how to join. The lesson itself is only sent to members.",
    link: "Pages and blog",
    href: "/features#storefront",
  },
  {
    title: "Welcome your first member",
    visual: <MemberAccountVisual />,
    body: "A new member creates an account on your store and pays by card. Once the payment goes through, they can start reading. Their account page shows what they have and when it renews.",
    link: "Checkout and payments",
    href: "/features#checkout",
  },
  {
    title: "Let renewals run",
    visual: <RenewalVisual />,
    body: "Stripe charges each renewal and pays you directly. Members can stop renewing from their account without writing to you, and they keep access until the time they’ve paid for runs out.",
  },
  {
    title: "Add or remove someone yourself",
    visual: <MemberListVisual />,
    body: "Give a friend free access, for a few days or with no end date. If you remove a member who pays by subscription, their renewal is canceled too, so they aren’t charged again.",
    link: "Orders and customers",
    href: "/features#orders",
  },
];

const movingStore: Step[] = [
  {
    title: "List who has paid, and until when",
    visual: <PaidThroughVisual />,
    body: "Download your member list from the old platform, with the date each person has paid through. Markii can’t import customer accounts, saved cards or subscriptions, so this list is what you’ll work from.",
  },
  {
    title: "Copy your lessons across",
    visual: <MembersPostExample store={store} club={name} photo={<StoreTypePhoto type="memberships" />} />,
    body: "Posts and pages don’t come over either. Add them to your new store and mark each one members only. Nobody sees them until you put the store live.",
    link: "Pages and blog",
    href: "/features#storefront",
  },
  {
    title: "Set your prices",
    visual: <MembershipPlansVisual />,
    body: "Create your monthly and yearly options and connect Stripe. You can keep the prices members pay today or change them now, since everyone will be joining again.",
    link: "Checkout and payments",
    href: "/features#checkout",
  },
  {
    title: "Invite members and honor their time",
    visual: <MemberMoveVisual />,
    body: "Ask each member to create an account on your new store. Then add the days they’ve already paid for, so nobody pays twice. You do this one person at a time, so a long list will take a while.",
  },
  {
    title: "Stop the old renewals and switch",
    visual: (
      <ChecklistVisual
        caption={`${store}’s moving list`}
        done={["Put the new store live", "Invite every member", "Add the days they’ve paid for", "Cancel old subscriptions"]}
        next="Point the domain at Markii"
      />
    ),
    body: "Cancel each subscription on the old platform before its next charge. When the days you added run out, members pick a plan and pay by card on your new store. Some won’t rejoin, so remind them before their time ends.",
    link: "Domains and redirects",
    href: "/features#storefront",
  },
];

export default function MembershipsPage() {
  return (
    <SellPage
      type="memberships"
      first={{
        title: "Sell access with a membership.",
        intro: `Charge for lessons, recipes or a private blog. Follow ${store}, an example cooking school, as it takes on its first member and lets renewals run.`,
        cta: "See the steps",
        heading: "From one lesson to a paying member",
        steps: firstStore,
        preview: <HeroPhoto caption={`${store}, our example store`}><StoreTypePhoto type="memberships" priority alt="Two people laughing over a pot in a bright kitchen during a cooking class" /></HeroPhoto>,
      }}
      moving={{
        title: "Bring your members with you.",
        intro: `Subscriptions can’t be transferred between platforms, so members join again. Follow ${store}, an example cooking school, as it moves without charging anyone twice.`,
        cta: "See the move",
        heading: "From your old platform to your own store",
        steps: movingStore,
        preview: <HeroPhoto caption={`${store}, our example store`}><StoreTypePhoto type="memberships" priority alt="Two people laughing over a pot in a bright kitchen during a cooking class" /></HeroPhoto>,
      }}
      more={{
        title: "As your membership grows",
        facts: [
          ["More than one level", "Create several memberships and choose which one opens each post, page or product."],
          ["Lessons on a schedule", "Write a month of posts in one sitting and pick the day each one goes live."],
          ["Members-only products", "Keep a recipe book or a small batch for members to buy."],
          ["A limited number of places", "Memberships never sell out unless you want them to. Set how many you’ll sell, and choose whether visitors see how many are left."],
          ["Video lessons", "Add a YouTube or Vimeo video to a members-only page."],
        ],
      }}
      limits={{
        title: "Before you start",
        facts: [
          ["It isn’t a course player", "Lessons are posts and pages. There are no quizzes, certificates or progress tracking."],
          ["Tax on renewals", "If you charge tax on a membership that renews, you’ll need Stripe Tax. Rates you enter in Markii only work for one-time sales."],
          ["Canceling isn’t a refund", "Stopping a renewal prevents the next charge. Money back is a separate step, and it’s your decision."],
        ],
      }}
      closing="What would your members come back for?"
    />
  );
}
