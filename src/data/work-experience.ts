export type WorkExperienceRole = {
  id?: string;
  periodLabel?: string;
  title: string;
  description?: string;
};

export type WorkExperienceCompany = {
  id?: string;
  company: string;
  companyDescription?: string;
  location?: string;
  companyPeriodLabel?: string;
  roles: WorkExperienceRole[];
};

export const workExperiences: WorkExperienceCompany[] = [
  {
    company: "Alibaba Travels Co.",
    companyDescription:
      "شرکت علی بابا پیشگام و از رهبران اصلی خدمات سفر آنلاین و کسب و کار گردشگری در ایران است.",
    companyPeriodLabel: "مارس ۲۰۲۳ تا اکنون",
    roles: [
      {
        title: "Technical Lead - Customer Excellency Team",
      },
      {
        title: "Technical Lead - Train and Bus Team",
      },
      {
        title: "Technical Lead - Bus Team",
      },
      {
        title: "Senior Software Engineer",
      },
    ],
  },
  {
    company: "Happy Developer",
    companyDescription:
      "در مسیر منتورینگ، بیش از ۱۵۰ برنامه نویس علاقه مند را با کوچینگ شخصی، مشاوره شغلی و پشتیبانی فنی همراهی کرده ام. نتیجه این همراهی، افزایش اعتمادبه نفس و حرکت هدفمند آن ها به سمت مسیر حرفه ای مهندسی نرم افزار بوده است.",
    companyPeriodLabel: "ژوئن ۲۰۲۱ تا اکنون",
    roles: [
      {
        title: "Software Engineering Mentor and Consultant",
      },
    ],
  },
  {
    company: "YouTube Creators",
    companyDescription:
      "در یوتیوب ویدیوهای آموزشی ساده و کاربردی برای شروع برنامه نویسی تولید می کنم تا مفاهیم اصلی برای تازه کارها قابل فهم و مسیر ورودشان به توسعه نرم افزار روشن باشد. همچنین درباره مهارت های نرم ضروری برای موفقیت بلندمدت هم محتوا منتشر می کنم.",
    companyPeriodLabel: "سپتامبر ۲۰۲۰ تا اکنون",
    roles: [
      {
        title: "Content Creator",
      },
    ],
  },
  {
    company: "TornoGame (E-Sports Platform)",
    companyDescription:
      "توسعه سرتاسری یک پلتفرم بزرگ مسابقات ورزش الکترونیک را از مرحله کشف محصول و طراحی معماری تا لانچ کامل رهبری کردم؛ پلتفرمی که از بازی هایی مثل Call of Duty Mobile و PUBG پشتیبانی می کرد. در این مسیر تیم مهندسی ارشد را هم برای تحویل سیستم های کلیدی هدایت کردم.",
    companyPeriodLabel: "فوریه ۲۰۲۵ تا نوامبر ۲۰۲۵",
    roles: [
      {
        title: "Technical Director",
      },
    ],
  },
  {
    company: "Sunflower Industrial Research Company (SIRCO)",
    companyDescription:
      "در این همکاری، روی ساختار سازمانی، تیم سازی و جذب نیروهای متخصص مشاوره فنی ارائه دادم و همزمان درباره معماری پروژه های بزرگ و پیچیده نیز همراه تیم بودم.",
    companyPeriodLabel: "اوت ۲۰۲۳ تا مه ۲۰۲۴",
    roles: [
      {
        title: "Technical Consultant",
      },
    ],
  },
  {
    company: "PayPing",
    companyDescription:
      "پی پینگ یکی از سیستم های پرداخت پیشرو در حوزه P2P و B2C است که برای بیش از ۲۰۰ هزار کاربر حقیقی و کسب و کارها، انتقال پول را ساده تر از روش های سنتی مانند خودپرداز یا درگاه بانکی کرده است. همچنین زیرساخت مالی لازم برای پلتفرم ها و مارکت پلیس ها را هم فراهم می کند.",
    companyPeriodLabel: "اکتبر ۲۰۱۷ تا مارس ۲۰۲۳",
    roles: [
      {
        title: "Back-End Technical Lead",
      },
      {
        title: "Software Engineer",
      },
      {
        title: "Back-End Developer",
      },
    ],
  },
  {
    company: "Freelance",
    companyDescription:
      "یک اپلیکیشن اندروید برای اداره کل آموزش و پرورش خراسان رضوی توسعه دادم که محتوای آموزشی شامل متن، ویدیو و تصویر را برای معلمان شاغل در پایه های مختلف ارائه می کرد. این اپلیکیشن بستری یکپارچه و در دسترس برای آموزش مستمر و توسعه حرفه ای معلمان فراهم کرد.",
    companyPeriodLabel: "مه ۲۰۱۷ تا دسامبر ۲۰۱۷",
    roles: [
      {
        title: "Web/Android Developer",
      },
    ],
  },
  {
    company: "Sadaf Food Industry",
    companyDescription:
      "یک اپلیکیشن اندروید با Java ساختم تا ارتباطات داخلی شرکت ساده تر شود و امکان پایش لحظه ای موجودی در همه شعب (مثل تعداد دقیق انواع ساندویچ) فراهم باشد. این راهکار دید عملیاتی را بهتر کرد و هماهنگی بین تیم ها را افزایش داد.",
    companyPeriodLabel: "مه ۲۰۱۷ تا دسامبر ۲۰۱۷",
    roles: [
      {
        title: "Android Developer",
      },
    ],
  },
];
