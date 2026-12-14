import { useEffect, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
import { useAuth } from '@/stores/auth'
import { api } from '@/lib/api'
import type { Site } from '@/lib/types'
import { ThemeToggle } from '@/components/ThemeToggle'
import styles from './Legal.module.css'

const UPDATED = '2026 年 12 月 14 日'

function Shell({ title, other, children }: { title: string; other: { to: string; label: string }; children: (school: string) => ReactNode }) {
  const navigate = useNavigate()
  const school = useAuth((s) => s.site.school_name) || '学校团委'
  const setSite = useAuth((s) => s.setSite)
  useEffect(() => {
    void api<Site>('/api/settings/public')
      .then((d) => setSite({ school_name: d.school_name, logo_path: d.logo_path, favicon_path: d.favicon_path }))
      .catch(() => undefined)
  }, [setSite])
  useEffect(() => {
    document.title = `${title} · ${school}`
  }, [title, school])
  return (
    <div className={styles.page}>
      <article className={styles.doc}>
        <div className={styles.top}>
          <button type="button" className={styles.back} onClick={() => (window.history.length > 1 ? navigate(-1) : navigate('/login'))}>
            <ArrowLeft size={14} /> 返回
          </button>
          <ThemeToggle />
        </div>
        <h1 className={styles.title}>{title}</h1>
        <div className={styles.meta}>
          {school} · 更新日期：{UPDATED}
        </div>
        {children(school)}
        <div className={styles.switch}>
          另请参阅：<Link to={other.to}>{other.label}</Link>
        </div>
      </article>
    </div>
  )
}

export function PrivacyPage() {
  return (
    <Shell title="隐私政策" other={{ to: '/terms', label: '服务条款' }}>
      {(school) => (
        <>
          <p>
            本平台（以下简称「本系统」）由<strong>{school}</strong>（以下简称「我们」）运营，用于校内团组织材料的收集、核对与归档。
            我们重视你的个人信息保护，并依据《中华人民共和国个人信息保护法》等法律法规处理你的个人信息。请在使用前仔细阅读本政策。
          </p>

          <h2>一、我们收集哪些信息</h2>
          <ul>
            <li><strong>账号信息</strong>：学号、姓名、年级、班级、身份（团委 / 团支书 / 团员 / 入团积极分子）。这些信息由团委统一导入或创建，用于登录和确定你可参与的收集任务。</li>
            <li><strong>你上传的材料</strong>：你在收集任务中上传的文件及其文件名、大小、上传时间。</li>
            <li><strong>安全与日志信息</strong>：登录时间、IP 地址、浏览器类型与设备标识、操作记录（如上传、下载、删除），用于账号安全、防止滥用和问题追溯。</li>
          </ul>
          <p>我们不会收集与校内材料收集无关的个人信息，也不会要求你提供身份证号、家庭住址、通讯录等信息，除非某项收集任务本身明确需要并由团委另行说明。</p>

          <h2>二、我们如何使用这些信息</h2>
          <ul>
            <li>为你提供登录、上传、查看任务进度等功能；</li>
            <li>供团委和本班团支书核对材料是否提交齐全、统计完成情况；</li>
            <li>保障系统安全，例如识别异常登录、防止暴力破解和恶意上传；</li>
            <li>在发生争议或安全事件时进行审计追溯。</li>
          </ul>
          <p>我们不会将你的个人信息用于广告、营销或与上述目的无关的用途。</p>

          <h2>三、信息的共享与公开</h2>
          <p>
            你上传的材料仅对<strong>团委管理员</strong>及<strong>与你相关的团支书</strong>（用于核对本班完成情况）可见。
            除法律法规要求或有权机关依法要求外，我们不会向任何第三方出售、出租或提供你的个人信息。
          </p>

          <h2>四、信息的存储与安全</h2>
          <ul>
            <li>上传的文件在服务器上加密存储，下载需经身份验证并使用一次性下载链接；</li>
            <li>密码经过不可逆的哈希处理后保存，任何人（包括管理员）都无法查看你的密码原文；</li>
            <li>数据存储在中华人民共和国境内或团委指定的服务器上；</li>
            <li>我们会采取合理的技术和管理措施保护数据，但互联网环境无法保证绝对安全。如发生个人信息安全事件，我们将按法律要求及时告知并采取补救措施。</li>
          </ul>

          <h2>五、保存期限</h2>
          <p>
            材料在相关收集任务及归档需要的期间内保存。被删除的文件会先进入回收站，在网站管理设置的保留期满后自动彻底删除；
            操作日志同样按设置的保留天数定期清理。账号注销或离校后，团委会按学校档案管理要求处理相关数据。
          </p>

          <h2>六、你的权利</h2>
          <ul>
            <li>你可以登录后查看自己上传的材料和任务完成状态；</li>
            <li>如发现个人信息有误，可以联系团委更正；</li>
            <li>如需撤回已提交的材料或删除个人信息，可以向团委提出申请，我们会在核实后依法处理（因档案管理需要依法保留的除外）。</li>
          </ul>

          <h2>七、未成年人保护</h2>
          <p>
            本系统的使用者可能包括未成年学生。我们仅在校内团组织工作所必需的范围内处理未成年人的个人信息。
            未成年人的监护人如对相关信息处理有疑问，可通过学校或团委与我们联系。
          </p>

          <h2>八、政策更新与联系我们</h2>
          <p>
            我们可能会根据法律法规或功能变化更新本政策，更新后会在本页面公布。若你对本政策或个人信息处理有任何疑问、意见或投诉，
            请联系{school}团委。
          </p>
        </>
      )}
    </Shell>
  )
}

export function TermsPage() {
  return (
    <Shell title="服务条款" other={{ to: '/privacy', label: '隐私政策' }}>
      {(school) => (
        <>
          <p>
            欢迎使用本平台（以下简称「本系统」）。本系统由<strong>{school}</strong>（以下简称「我们」）提供，
            仅用于校内团组织的材料收集与归档。你登录或使用本系统，即表示你已阅读并同意本条款及《隐私政策》。
          </p>

          <h2>一、账号</h2>
          <ul>
            <li>账号由团委统一创建和分配，仅限本人使用，不得转借、出租或与他人共享；</li>
            <li>首次登录须修改初始密码，请妥善保管密码。因你保管不当导致的账号被盗用，由你自行承担相应后果；</li>
            <li>如发现账号异常，请立即修改密码并告知团委。</li>
          </ul>

          <h2>二、上传内容</h2>
          <ul>
            <li>请按收集任务的要求上传真实、完整的材料，并对材料内容的真实性负责；</li>
            <li>不得上传与任务无关的文件，不得上传含有病毒、木马等恶意程序的文件；</li>
            <li>不得上传违反法律法规、校规校纪或侵犯他人合法权益（如隐私、著作权）的内容；</li>
            <li>上传的材料归你或学校所有，你同意团委为完成材料收集、核对和归档的需要使用、保存和导出这些材料。</li>
          </ul>

          <h2>三、使用规范</h2>
          <ul>
            <li>不得尝试未经授权访问他人账号或数据，不得干扰、攻击系统正常运行；</li>
            <li>不得使用自动化脚本批量访问或抓取本系统；</li>
            <li>团支书、团委在使用管理功能时，应仅为工作需要查看和处理他人材料，不得外传或挪作他用。</li>
          </ul>
          <p>违反上述规定的，我们有权视情节限制或封禁账号，并按校规处理；情节严重的，依法追究责任。</p>

          <h2>四、服务的变更与中断</h2>
          <p>
            我们会尽力保障系统稳定运行，但可能因维护升级、网络故障或其他不可抗力导致服务暂时中断。重要截止时间前请预留足够时间上传，
            如因系统原因无法按时提交，请及时联系团委说明情况。
          </p>

          <h2>五、免责</h2>
          <p>
            对于因你本人操作不当、设备或网络问题造成的上传失败、材料丢失或逾期，我们不承担责任。我们会定期维护数据，但仍建议你自行保留重要材料的原件或副本。
          </p>

          <h2>六、条款更新</h2>
          <p>我们可能根据实际需要修改本条款，修改后会在本页面公布。你在条款更新后继续使用本系统，即视为接受更新后的条款。</p>

          <h2>七、联系我们</h2>
          <p>如对本条款有任何疑问，请联系{school}团委。</p>
        </>
      )}
    </Shell>
  )
}
