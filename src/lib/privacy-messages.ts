import type { Locale } from "./messages";

type Section = { title: string; items: string[] };

type PrivacyMessages = {
  title: string;
  updated: string;
  intro: string;
  sections: Section[];
  back: string;
  link: string;
  summary: string;
  open: string;
};

// State only what the app does. Recheck this page when data handling, providers or retention change.
export const privacyMessages: Record<Locale, PrivacyMessages> = {
  vi: {
    title: "Quyền riêng tư",
    link: "Quyền riêng tư",
    summary: "Dữ liệu được lưu, quyền xóa và thời gian lưu giữ",
    open: "Xem",
    back: "Quay lại",
    updated: "Cập nhật ngày 13/12/2026",
    intro: "IMO thật dễ là nơi các con luyện đề và bố mẹ theo dõi việc học. Chúng tôi chỉ giữ những gì cần cho việc đó, không chạy quảng cáo và không dùng công cụ theo dõi của bên thứ ba.",
    sections: [
      {
        title: "Chúng tôi lưu những gì",
        items: [
          "Tài khoản người lớn: địa chỉ email, tên hiển thị nếu đăng nhập bằng Google, và vai trò trong gia đình.",
          "Hồ sơ của con: tên gọi, lớp và hình đại diện. Chúng tôi không hỏi họ tên đầy đủ, ngày sinh, trường học hay ảnh của con.",
          "Việc học: câu trả lời, điểm, thời gian làm bài, câu đánh dấu, nhận xét và lời nhắn của bố mẹ, bài được giao, câu làm lại, từ vựng, các lần mở bản dịch, phần thưởng và cài đặt.",
          "Vận hành: lựa chọn nhận email, trạng thái gửi email, đánh giá câu trả lời AI và nhật ký thao tác quản lý gia đình.",
          "Cookie: một cookie để giữ phiên đăng nhập và một cookie nhớ ngôn ngữ giao diện.",
        ],
      },
      {
        title: "Dịch vụ chúng tôi dùng",
        items: [
          "Supabase lưu dữ liệu, tệp và xử lý đăng nhập. Vercel chạy trang web.",
          "Google xử lý đăng nhập bằng Google. Gmail gửi mã đăng nhập, lời mời và email thông báo. Email tổng kết có tên gọi của con, số đề, điểm và chủ đề cần luyện.",
          "Khi cần AI giải thích đề hoặc viết lời giải, OpenAI nhận nội dung câu hỏi của đề, loại yêu cầu và ngôn ngữ. Tên, câu trả lời và điểm của con không được gửi đi.",
          "Video lời giải dùng trình phát YouTube ở chế độ tăng cường quyền riêng tư và chỉ tải khi có người mở lời giải.",
          "Đọc thành tiếng dùng giọng đọc của thiết bị hoặc trình duyệt.",
        ],
      },
      {
        title: "Ai xem được",
        items: [
          "Chỉ những người lớn đang là thành viên gia đình xem được hồ sơ và bài làm của các con.",
          "Người rời gia đình mất quyền xem ngay. Hồ sơ và lịch sử học vẫn ở lại với gia đình.",
        ],
      },
      {
        title: "Bố mẹ kiểm soát dữ liệu",
        items: [
          "Quản trị viên gia đình có thể tải dữ liệu bài làm dạng CSV trong Cài đặt.",
          "Quản trị viên có thể xóa lịch sử làm bài của một con (hồ sơ, cài đặt, từ vựng và bài được giao vẫn giữ), hoặc xóa cả hồ sơ cùng mọi dữ liệu của hồ sơ.",
          "Bạn có thể bật, tắt email thông báo và rời gia đình bất cứ lúc nào.",
        ],
      },
      {
        title: "Lưu giữ bao lâu",
        items: [
          "Dữ liệu của gia đình đang hoạt động được giữ cho đến khi quản trị viên xóa hoặc gia đình đóng.",
          "Khi thành viên cuối cùng rời đi, gia đình đóng ngay và dữ liệu được xóa vĩnh viễn sau 30 ngày.",
          "Chúng tôi đặt mục tiêu để dữ liệu đã xóa hết hạn khỏi bản sao lưu trong vòng 30 ngày. Chúng tôi giữ riêng mã số và thời điểm của mỗi lần xóa để xóa lại nếu phải khôi phục từ bản sao lưu.",
        ],
      },
    ],
  },
  en: {
    title: "Privacy",
    link: "Privacy",
    summary: "What we store, deletion controls and retention",
    open: "Read",
    back: "Back",
    updated: "Updated 13 December 2026",
    intro: "IMO thật dễ is where children practise maths papers and parents follow their learning. We keep only what that needs, show no advertising and use no third-party tracking tools.",
    sections: [
      {
        title: "What we store",
        items: [
          "Adult accounts: email address, display name when you sign in with Google, and family role.",
          "Child profiles: nickname, grade and avatar. We do not ask for a child's full name, date of birth, school or photo.",
          "Learning: answers, scores, time spent, flags, parent reviews and notes, assignments, retries, vocabulary, translation views, rewards and settings.",
          "Operations: email preferences, email delivery status, ratings of AI answers and a log of family management actions.",
          "Cookies: one that keeps you signed in and one that remembers the interface language.",
        ],
      },
      {
        title: "Services we use",
        items: [
          "Supabase stores data and files and handles sign-in. Vercel runs the website.",
          "Google handles Google sign-in. Gmail delivers sign-in codes, invitations and notification emails. Summary emails include a child's nickname, paper count, scores and topics to practise.",
          "When AI is asked to explain a question or write a solution, OpenAI receives the paper's question content, the type of request and the language. A child's name, answers and scores are not sent.",
          "Solution videos use YouTube's privacy-enhanced player, which loads only when someone opens a solution.",
          "Read-aloud uses the voices of your device or browser.",
        ],
      },
      {
        title: "Who can see it",
        items: [
          "Only adults who are current members of your family can see your children's profiles and work.",
          "Someone who leaves the family loses access at once. Profiles and learning history stay with the family.",
        ],
      },
      {
        title: "Your controls",
        items: [
          "The family admin can download attempt data as CSV in Settings.",
          "The admin can delete a child's learning history (the profile, settings, vocabulary and assigned papers remain), or delete the whole profile with all its data.",
          "You can turn notification emails on or off and leave the family at any time.",
        ],
      },
      {
        title: "How long we keep it",
        items: [
          "An active family's data is kept until the admin deletes it or the family closes.",
          "When the last member leaves, the family closes at once and its data is permanently removed after 30 days.",
          "We aim for deleted data to expire from backups within 30 days. We separately keep the ID and time of each deletion so that it can be applied again if a backup is restored.",
        ],
      },
    ],
  },
};
