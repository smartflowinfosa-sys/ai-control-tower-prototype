import Office360Client from "@/components/office360/Office360Client";

export const metadata = {
  title: "Zahi workplace | Zahi Control Tower",
  description:
    "بيئة العمل الحية لمقر عمليات زاهي في جدة — أجنحة الأقسام، Meeting room، و Zahi agent",
};

export default function Office360Page() {
  return <Office360Client />;
}
