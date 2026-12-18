/* Seed data — ILLUSTRATIVE. Replace via the app's Import screens with the
 * approved LAD competency dictionary, job matrix and staff list.
 * Nothing in this file is real employee data. */
window.SEED = (function () {
  const groups = [
    { id: 'G1', en: 'Excellence in Legal Work', ar: 'التميز في العمل القانوني' },
    { id: 'G2', en: 'Partnership & Reliability', ar: 'الشراكة والموثوقية' },
    { id: 'G3', en: 'Proactivity & Agility', ar: 'الاستباقية والمرونة' },
    { id: 'G4', en: 'Effective Leadership', ar: 'القيادة الفعالة' },
  ];
  // [id, group, en, ar, definition, L1, L2, L3]  — descriptors separated by ';'
  const C = [
    ['C01','G1','Legal Drafting','الصياغة القانونية','Prepares clear, accurate and logically structured legal documents supported by sound legal principles.',
      'Understands basic drafting principles; Prepares simple documents with guidance; Uses clear language and accurate references; Presents facts in a logical sequence',
      'Structures complex facts and legal reasoning; Uses accurate legal terminology; Develops coherent legal arguments; Improves drafts from technical feedback',
      'Drafts complex and sensitive documents; Anticipates opposing arguments; Uses advanced references and precedents; Reviews team outputs and sets quality standards'],
    ['C02','G1','Legal Research & Analysis','البحث والتحليل القانوني','Locates, interprets and applies legislation, case law and doctrine to reach sound legal conclusions.',
      'Finds relevant legislation with guidance; Summarises sources accurately; Identifies the main legal issue',
      'Researches independently across sources; Analyses conflicting authorities; Reaches reasoned conclusions',
      'Resolves novel or ambiguous questions; Builds authoritative research positions; Guides others on method'],
    ['C03','G1','Litigation Procedures','إجراءات التقاضي','Applies procedural law and court practice to manage cases effectively before judicial bodies.',
      'Knows core procedural steps; Tracks deadlines under supervision; Prepares filings to templates',
      'Manages case files end to end; Anticipates procedural risks; Represents in routine hearings',
      'Leads complex and high-value cases; Shapes litigation strategy; Advises on procedural reform'],
    ['C04','G1','Legislative Drafting','الصياغة التشريعية','Drafts and reviews legislation and regulations that are coherent, enforceable and consistent with the legal system.',
      'Understands legislative structure; Checks consistency of terms; Supports drafting under guidance',
      'Drafts provisions independently; Identifies conflicts with existing law; Prepares explanatory notes',
      'Leads drafting of major legislation; Resolves systemic inconsistencies; Advises senior stakeholders'],
    ['C05','G1','Contract Review','مراجعة العقود','Reviews and negotiates contracts to protect the government entity\'s legal and financial position.',
      'Identifies standard clauses; Flags obvious risks; Uses checklists accurately',
      'Reviews non-standard terms; Proposes protective drafting; Supports negotiations',
      'Leads complex negotiations; Designs contract standards; Advises on strategic risk allocation'],
    ['C06','G1','Arbitration & ADR','التحكيم والوسائل البديلة','Manages arbitration and alternative dispute resolution to achieve favourable and efficient outcomes.',
      'Understands ADR frameworks; Prepares bundles and chronologies; Supports case teams',
      'Drafts pleadings and submissions; Manages tribunal timetables; Assesses settlement options',
      'Leads arbitrations; Selects strategy and experts; Advises on institutional rules and enforcement'],
    ['C07','G1','Regulatory Compliance','الامتثال التنظيمي','Interprets and applies regulatory requirements to licensing, supervision and enforcement decisions.',
      'Knows the applicable regulations; Applies checklists to files; Escalates unclear cases',
      'Assesses compliance independently; Recommends regulatory action; Drafts decisions',
      'Designs supervisory approaches; Handles contentious enforcement; Advises on policy change'],
    ['C08','G1','Legal Opinion Writing','إعداد الآراء القانونية','Produces reasoned legal opinions that give decision-makers clear, defensible advice.',
      'Structures a basic opinion; States facts and law accurately; Works from precedents',
      'Writes independent opinions on standard matters; Weighs alternatives; States risk clearly',
      'Delivers opinions on sensitive matters; Advises senior leadership; Sets opinion quality standards'],
    ['C09','G2','Effective Communication','التواصل الفعال','Communicates clearly and persuasively in Arabic and English, orally and in writing.',
      'Communicates clearly in routine matters; Listens actively; Uses correct register',
      'Adapts message to audience; Presents confidently; Handles difficult conversations',
      'Communicates on sensitive matters at senior level; Influences stakeholders; Coaches others'],
    ['C10','G2','Customer Service','خدمة المتعاملين','Delivers responsive, respectful service to internal and external customers.',
      'Responds courteously and on time; Follows service standards; Records requests accurately',
      'Resolves complex requests; Anticipates customer needs; Handles complaints effectively',
      'Redesigns service journeys; Sets service standards; Leads service improvement'],
    ['C11','G2','Teamwork & Collaboration','العمل الجماعي والتعاون','Works constructively with colleagues and other entities to achieve shared goals.',
      'Contributes reliably to team tasks; Shares information; Supports colleagues',
      'Builds cross-team cooperation; Resolves friction; Shares expertise proactively',
      'Builds partnerships across entities; Creates a collaborative culture; Leads joint initiatives'],
    ['C12','G2','Integrity & Confidentiality','النزاهة والسرية','Acts with integrity and protects confidential and privileged information.',
      'Follows confidentiality rules; Declares conflicts; Acts honestly',
      'Applies judgement in grey areas; Protects sensitive data in practice; Challenges poor conduct',
      'Models ethical leadership; Sets integrity controls; Advises on ethical dilemmas'],
    ['C13','G2','Stakeholder Management','إدارة أصحاب المصلحة','Builds trusted relationships with government entities, courts and the profession.',
      'Identifies key stakeholders; Maintains professional contact; Keeps records of interactions',
      'Manages expectations; Builds trust over time; Coordinates multiple parties',
      'Manages senior and sensitive relationships; Negotiates shared positions; Represents the Department'],
    ['C14','G2','Reliability & Accountability','الموثوقية والمساءلة','Delivers commitments on time and to standard, and owns outcomes.',
      'Meets deadlines with reminders; Owns own tasks; Reports progress',
      'Delivers consistently without supervision; Owns errors and fixes them; Plans workload',
      'Owns unit outcomes; Builds accountability systems; Sets performance standards'],
    ['C15','G2','Negotiation','التفاوض','Negotiates to reach outcomes that protect the entity\'s interests and relationships.',
      'Prepares negotiation notes; Understands positions and interests; Supports negotiators',
      'Leads routine negotiations; Uses evidence to persuade; Identifies trade-offs',
      'Leads high-stakes negotiations; Shapes negotiation strategy; Trains negotiators'],
    ['C16','G2','Cross-cultural Awareness','الوعي الثقافي','Works effectively across the diverse cultures of Dubai\'s legal community.',
      'Shows respect for differences; Adapts tone appropriately; Avoids assumptions',
      'Bridges cultural differences in practice; Adapts communication style; Builds inclusive teams',
      'Leads inclusive practice; Advises on cultural considerations; Represents the Department internationally'],
    ['C17','G3','Digital Literacy','الثقافة الرقمية','Uses digital tools and legal technology to work efficiently and securely.',
      'Uses core systems correctly; Follows information-security rules; Learns new tools with support',
      'Uses legal-tech tools independently; Automates routine work; Supports colleagues',
      'Leads digital adoption; Designs digital workflows; Evaluates new legal technology'],
    ['C18','G3','Innovative Thinking','التفكير الابتكاري','Generates and tests new ideas that improve legal services and outcomes.',
      'Suggests improvements; Is open to new approaches; Shares ideas',
      'Develops and pilots ideas; Challenges established practice constructively; Measures results',
      'Leads innovation programmes; Creates conditions for innovation; Scales successful ideas'],
    ['C19','G3','Problem Solving','حل المشكلات','Analyses problems and develops practical, lawful solutions.',
      'Identifies the problem; Gathers relevant facts; Applies known solutions',
      'Analyses root causes; Weighs options; Implements solutions independently',
      'Solves complex systemic problems; Anticipates second-order effects; Guides others'],
    ['C20','G3','Adaptability','المرونة والتكيف','Adjusts effectively to changing priorities, laws and working methods.',
      'Accepts change; Adjusts tasks when asked; Stays productive under change',
      'Adapts quickly to new laws and processes; Helps others adapt; Reprioritises well',
      'Leads change; Builds resilient teams; Turns disruption into opportunity'],
    ['C21','G3','Risk Management','إدارة المخاطر','Identifies, assesses and mitigates legal and operational risk.',
      'Recognises obvious risks; Escalates promptly; Follows controls',
      'Assesses likelihood and impact; Proposes mitigations; Monitors risk registers',
      'Designs risk frameworks; Advises on strategic legal risk; Leads crisis response'],
    ['C22','G3','Continuous Learning','التعلم المستمر','Takes ownership of professional development and applies new knowledge.',
      'Completes required learning; Seeks feedback; Applies basic learning',
      'Plans own development; Applies learning to improve work; Shares knowledge',
      'Builds a learning culture; Develops learning content; Mentors others'],
    ['C23','G3','Data-driven Decision Making','اتخاذ القرار المبني على البيانات','Uses data and evidence to inform legal and operational decisions.',
      'Reads basic reports; Records data accurately; Uses data when directed',
      'Analyses data to support recommendations; Builds simple dashboards; Questions data quality',
      'Sets data-driven strategy; Defines indicators; Leads evidence-based policy'],
    ['C24','G3','Initiative','المبادرة','Acts ahead of need and takes ownership beyond the immediate task.',
      'Takes on extra tasks when asked; Raises issues early; Volunteers',
      'Acts without prompting; Anticipates issues; Owns improvements',
      'Drives strategic initiatives; Creates opportunities for others; Leads by example'],
    ['C25','G4','Strategic Thinking','التفكير الاستراتيجي','Connects legal work to the Department\'s strategy and Dubai\'s priorities.',
      'Understands Department goals; Links tasks to objectives; Asks about direction',
      'Plans work against strategy; Identifies trends; Contributes to plans',
      'Shapes strategy; Anticipates long-term legal change; Aligns units to direction'],
    ['C26','G4','Decision Making','اتخاذ القرار','Makes timely, sound decisions within delegated authority.',
      'Makes routine decisions; Escalates appropriately; Explains choices',
      'Decides under ambiguity; Balances competing interests; Owns decisions',
      'Makes high-impact decisions; Sets decision frameworks; Delegates effectively'],
    ['C27','G4','Developing Others','تطوير الآخرين','Develops the capability of colleagues through coaching, feedback and opportunity.',
      'Shares knowledge informally; Gives helpful feedback; Supports new joiners',
      'Coaches colleagues; Delegates for development; Gives structured feedback',
      'Builds succession; Designs development programmes; Develops future leaders'],
    ['C28','G4','Team Leadership','قيادة الفريق','Leads teams to deliver results with engagement and accountability.',
      'Coordinates small tasks; Supports team morale; Follows team plans',
      'Leads a team day to day; Sets goals and reviews performance; Resolves conflict',
      'Leads multiple teams; Builds high-performance culture; Manages performance issues'],
    ['C29','G4','Performance Management','إدارة الأداء','Sets clear expectations and manages performance fairly and consistently.',
      'Understands own objectives; Tracks own performance; Accepts feedback',
      'Sets objectives for others; Conducts fair reviews; Addresses underperformance',
      'Designs performance systems; Calibrates across units; Links performance to development'],
    ['C30','G4','Change Leadership','قيادة التغيير','Leads people through change with clarity and purpose.',
      'Supports change initiatives; Communicates changes accurately; Adapts own work',
      'Leads change in own unit; Manages resistance; Tracks adoption',
      'Leads Department-wide change; Builds change capability; Sustains new ways of working'],
    ['C31','G4','Governance & Policy','الحوكمة والسياسات','Develops and applies policies, delegations and governance frameworks.',
      'Follows policies correctly; Knows delegations; Records decisions',
      'Applies governance to complex cases; Drafts procedures; Audits compliance',
      'Designs governance frameworks; Advises leadership; Leads policy reform'],
    ['C32','G4','Resource Planning','تخطيط الموارد','Plans people, budget and workload to deliver priorities.',
      'Manages own time; Reports workload accurately; Uses resources responsibly',
      'Plans team workload; Forecasts needs; Balances priorities',
      'Plans unit resources and budget; Aligns capacity to strategy; Optimises allocation'],
  ];
  const competencies = C.map(r => ({ id: r[0], group: r[1], en: r[2], ar: r[3], def: r[4],
    levels: { 1: r[5].split('; '), 2: r[6].split('; '), 3: r[7].split('; ') } }));

  const titles = [
    { id: 'T1', en: 'Legal Assistant', rank: 1 },
    { id: 'T2', en: 'Legal Officer', rank: 2 },
    { id: 'T3', en: 'Senior Legal Officer', rank: 3 },
    { id: 'T4', en: 'Legal Counsel Band B', rank: 4 },
    { id: 'T5', en: 'Legal Counsel Band A', rank: 5 },
    { id: 'T6', en: 'Senior Legal Counsel', rank: 6 },
    { id: 'T7', en: 'Head of Section', rank: 7 },
  ];
  const sections = [
    ['S01','Government Disputes Department','Legal Disputes Section',['C03','C01','C02','C08']],
    ['S02','Government Disputes Department','Arbitration Section',['C06','C01','C15','C02']],
    ['S03','Government Disputes Department','Enforcement Section',['C03','C21','C13']],
    ['S04','Legislation Department','Legislative Drafting Section',['C04','C02','C01']],
    ['S05','Legislation Department','Legislative Review Section',['C04','C08','C02']],
    ['S06','Legal Advisory Department','Legal Opinions Section',['C08','C02','C01']],
    ['S07','Legal Advisory Department','Contracts Section',['C05','C15','C21']],
    ['S08','Legal Profession Department','Advocacy Firms Licensing Section',['C07','C10','C12']],
    ['S09','Legal Profession Department','Supervision & Inspection Section',['C07','C21','C13']],
    ['S10','Legal Profession Department','Professional Development Section',['C22','C09','C27']],
    ['S11','Legal Profession Department','Disciplinary Affairs Section',['C07','C08','C12']],
    ['S12','Legal Studies Department','Legal Research Section',['C02','C23','C18']],
    ['S13','Legal Studies Department','Legal Translation Section',['C09','C01','C16']],
    ['S14','Support Services','Legal Technology Section',['C17','C23','C18']],
  ].map(s => ({ id: s[0], dept: s[1], en: s[2], focus: s[3] }));

  // Generate 98 profiles: grade sets the breadth and depth; section focus raises core skills.
  const core = ['C09','C11','C12','C14','C17','C19','C10','C22'];
  const lead = ['C25','C26','C27','C28','C29','C30','C31','C32'];
  const profiles = {};
  sections.forEach(s => titles.forEach(t => {
    const req = {}; const r = t.rank;
    s.focus.forEach((c, i) => { req[c] = Math.min(3, Math.max(1, Math.ceil(r / 2.4) + (i === 0 && r >= 5 ? 1 : 0))); });
    core.slice(0, 4 + Math.min(4, r)).forEach(c => { if (!req[c]) req[c] = Math.min(3, Math.max(1, Math.round(r / 3))); });
    ['C21','C20','C24'].forEach(c => { if (r >= 3 && !req[c]) req[c] = r >= 6 ? 3 : 2; });
    if (r >= 4) lead.slice(0, r - 2).forEach(c => { if (!req[c]) req[c] = r >= 7 ? 3 : r >= 6 ? 2 : 1; });
    profiles[s.id + '|' + t.id] = { req, critical: s.focus.slice(0, 2), version: 1 };
  }));

  const first = ['Aisha','Omar','Fatima','Khalid','Mariam','Hamad','Noura','Saeed','Layla','Rashid','Hessa','Yousef','Amna','Majid','Shamma','Faisal','Reem','Ahmed','Maitha','Sultan','Hind','Abdulla','Moza','Salem','Latifa','Hassan','Alia','Juma','Sara','Obaid','Dana','Mohammed','Asma','Nasser','Ruqaya','Talal'];
  const employees = []; let n = 0;
  ['S01','S02','S08'].forEach(sid => {
    const ids = [];
    [7,6,5,5,4,4,3,3,2,2,1,1].forEach(rank => {
      const e = { id: 'E' + String(++n).padStart(3, '0'), name: first[(n - 1) % first.length] + ' ' + String.fromCharCode(64 + ((n * 7) % 26) + 1) + '.',
        email: 'employee' + n + '@example.gov.ae', sectionId: sid, titleId: 'T' + rank, managerId: null };
      employees.push(e); ids.push(e);
    });
    const head = ids[0];
    ids.forEach(e => { if (e !== head) e.managerId = (e.titleId <= 'T3' ? ids[2] : head).id; });
    ids[2].managerId = head.id;
  });

  const interventions = [];
  let k = 0;
  competencies.forEach(c => {
    [[1,2],[2,3]].forEach(([f, t]) => {
      const lvl = t === 2 ? 'intermediate' : 'advanced';
      interventions.push(
        { id: 'I' + (++k), compId: c.id, from: f, to: t, mode: '70', text: `Lead ${t === 3 ? 'two complex' : 'three routine'} pieces of work requiring ${c.en.toLowerCase()}, reviewed by a Level ${t} practitioner`, evidence: 'Reviewed work product and reviewer feedback', days: 90 },
        { id: 'I' + (++k), compId: c.id, from: f, to: t, mode: '20', text: `Fortnightly review sessions with a mentor holding Level ${t} in ${c.en}`, evidence: 'Mentoring log and observed improvement', days: 90 },
        { id: 'I' + (++k), compId: c.id, from: f, to: t, mode: '10', text: `Complete an approved ${lvl} CLPD course in ${c.en}`, evidence: 'Completion record and application in work', days: 60, clpd: true });
    });
  });

  return { groups, competencies, titles, sections, profiles, employees, interventions };
})();
