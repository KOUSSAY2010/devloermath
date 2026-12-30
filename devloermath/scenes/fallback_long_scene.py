from manim import *
import math

config.pixel_width = 1280
config.pixel_height = 720
config.frame_width = 16
config.frame_height = 9
config.background_color = "#0D1117"


class DevloerMathLongScene(ThreeDScene):
    """High-retention 16:9 3D Gabriel's Horn Paradox (~2.2 min, zero dead air)."""

    def construct(self):
        # ── Beat 1: Intuition & Shaded 3D Gabriel's Horn (32s) ──
        self.set_camera_orientation(phi=66 * DEGREES, theta=-48 * DEGREES)

        title = Text("Gabriel's Horn Paradox  |  بوق جبريل", font_size=36, color="#F4F1DE").to_edge(UP, buff=0.4)
        subtitle = Text("Finite Volume, Infinite Surface", font_size=22, color="#4ECDC4").next_to(title, DOWN, buff=0.16)
        eq_main = MathTex(r"y = \frac{1}{x}, \quad x \ge 1", font_size=34, color="#E9C46A").to_corner(DL, buff=0.45)

        self.add_fixed_in_frame_mobjects(title, subtitle, eq_main)
        self.play(Write(title), run_time=2.5)
        self.play(FadeIn(subtitle), Write(eq_main), run_time=2.5)

        axes_3d = ThreeDAxes(
            x_range=[0, 7.5, 1],
            y_range=[-1.6, 1.6, 0.5],
            z_range=[-1.6, 1.6, 0.5],
            x_length=8.6,
            y_length=3.6,
            z_length=3.6,
            axis_config={"stroke_color": "#8B949E", "stroke_width": 1.8},
        ).shift(LEFT * 2.5)

        horn = Surface(
            lambda u, v: axes_3d.c2p(u, (1.0 / u) * math.cos(v), (1.0 / u) * math.sin(v)),
            u_range=[1.0, 6.8],
            v_range=[0, TAU],
            resolution=(28, 24),
            fill_opacity=0.88,
            checkerboard_colors=["#4ECDC4", "#1F6F78"],
            stroke_color="#A3B18A",
            stroke_width=0.5,
        )

        self.play(Create(axes_3d), run_time=3.0)
        self.play(Create(horn), run_time=7.0)
        self.begin_ambient_camera_rotation(rate=0.22)
        self.wait(3.5)

        # Highlight the profile curve y = 1/x on top of the horn
        profile = ParametricFunction(
            lambda t: axes_3d.c2p(t, 0, 1.0 / t),
            t_range=[1.0, 6.8],
            color="#E9C46A",
            stroke_width=4.5,
        )
        self.play(Create(profile), run_time=4.0)
        self.wait(3.0)

        # ── Beat 2: Animated Disc/Shell Slicing along x (28s) ──
        slice_x = ValueTracker(1.2)

        def make_disc():
            x0 = slice_x.get_value()
            r0 = 1.0 / x0
            return ParametricFunction(
                lambda v: axes_3d.c2p(x0, r0 * math.cos(v), r0 * math.sin(v)),
                t_range=[0, TAU],
                color="#FF6B6B",
                stroke_width=5.5,
            )

        disc_ring = always_redraw(make_disc)
        slice_readout = always_redraw(
            lambda: Text(
                f"x = {slice_x.get_value():.2f}   |   r = {1.0 / slice_x.get_value():.2f}   |   dV ~ 1/x^2",
                font_size=22,
                color="#E9C46A",
            ).to_corner(DR, buff=0.45)
        )
        self.add_fixed_in_frame_mobjects(slice_readout)
        self.play(FadeIn(disc_ring), FadeIn(slice_readout), run_time=2.0)
        self.play(slice_x.animate.set_value(6.2), run_time=12.0, rate_func=smooth)
        self.wait(2.5)
        self.play(slice_x.animate.set_value(1.5), run_time=6.0, rate_func=smooth)
        self.stop_ambient_camera_rotation()

        self.play(
            FadeOut(horn),
            FadeOut(profile),
            FadeOut(disc_ring),
            FadeOut(axes_3d),
            FadeOut(slice_readout),
            FadeOut(subtitle),
            FadeOut(eq_main),
            run_time=3.0,
        )

        # ── Beat 3: Crisp LaTeX Volume vs Surface Derivation (38s) ──
        self.set_camera_orientation(phi=0 * DEGREES, theta=-90 * DEGREES)
        self.play(title.animate.scale(0.85).to_edge(UP, buff=0.4), run_time=1.5)

        vol_hdr = Text("1. Volume (Finite!)", font_size=26, color="#4ECDC4").move_to(LEFT * 3.5 + UP * 1.9)
        vol_eq1 = MathTex(r"V = \pi \int_{1}^{\infty} \left(\frac{1}{x}\right)^2 dx", font_size=34, color="#F4F1DE").next_to(vol_hdr, DOWN, buff=0.45)
        vol_eq2 = MathTex(r"V = \pi \left[ -\frac{1}{x} \right]_{1}^{\infty} = \pi \approx 3.14", font_size=34, color="#4ECDC4").next_to(vol_eq1, DOWN, buff=0.4)

        area_hdr = Text("2. Surface Area (Infinite!)", font_size=26, color="#FF6B6B").move_to(RIGHT * 3.5 + UP * 1.9)
        area_eq1 = MathTex(r"A > 2\pi \int_{1}^{\infty} \frac{1}{x}\, dx", font_size=34, color="#F4F1DE").next_to(area_hdr, DOWN, buff=0.45)
        area_eq2 = MathTex(r"A > 2\pi \left[ \ln(x) \right]_{1}^{\infty} = \infty", font_size=34, color="#FF6B6B").next_to(area_eq1, DOWN, buff=0.4)

        divider = Line(UP * 2.3, DOWN * 1.4, color="#30363D", stroke_width=2.5)
        self.play(Create(divider), Write(vol_hdr), Write(area_hdr), run_time=3.5)
        self.play(Write(vol_eq1), run_time=5.0)
        self.play(Write(vol_eq2), run_time=5.0)
        self.wait(2.5)
        self.play(Write(area_eq1), run_time=5.0)
        self.play(Write(area_eq2), run_time=5.0)
        self.wait(3.5)

        # ── Beat 4: Real-vs-Math Paradox Comparison (24s) ──
        paradox_box = RoundedRectangle(width=12.6, height=1.85, corner_radius=0.2, color="#E9C46A", fill_color="#161B22", fill_opacity=0.92, stroke_width=2.5).move_to(DOWN * 1.55)
        p_line1 = Text("Paradox: Fill it with 3.14 L of paint — yet infinite paint to coat the outside!", font_size=22, color="#F4F1DE").move_to(paradox_box.get_center() + UP * 0.35)
        p_line2 = Text("حجم محدود (π) × مساحة سطح لا نهائية (∞) — رياضيات مثالية بلا سمك ذري", font_size=21, color="#A3B18A").move_to(paradox_box.get_center() + DOWN * 0.35)

        self.play(FadeIn(paradox_box), Write(p_line1), run_time=4.5)
        self.play(Write(p_line2), run_time=4.0)
        self.wait(4.0)

        self.play(
            FadeOut(vol_hdr), FadeOut(vol_eq1), FadeOut(vol_eq2),
            FadeOut(area_hdr), FadeOut(area_eq1), FadeOut(area_eq2),
            FadeOut(divider), FadeOut(paradox_box), FadeOut(p_line1), FadeOut(p_line2),
            run_time=2.5,
        )

        # ── Beat 5: Engagement Outro with Heart ❤️ (14s) ──
        takeaway = Text("Infinite geometry from a single 1/x curve.", font_size=30, color="#F4F1DE").move_to(UP * 0.6)
        like_pill = RoundedRectangle(width=2.6, height=0.75, corner_radius=0.37, color="#4ECDC4", stroke_width=3)
        like_txt = Text("LIKE", font_size=24, color="#F4F1DE").move_to(like_pill)
        comm_pill = RoundedRectangle(width=2.9, height=0.75, corner_radius=0.37, color="#A3B18A", stroke_width=3)
        comm_txt = Text("COMMENT", font_size=24, color="#F4F1DE").move_to(comm_pill)
        sub_pill = RoundedRectangle(width=3.2, height=0.82, corner_radius=0.41, color="#E63946", fill_color="#E63946", fill_opacity=0.25, stroke_width=3.5)
        sub_txt = Text("SUBSCRIBE", font_size=24, color="#F4F1DE").move_to(sub_pill)
        heart_pts = [
            [0.025 * (16 * (math.sin(t) ** 3)), 0.025 * (13 * math.cos(t) - 5 * math.cos(2 * t) - 2 * math.cos(3 * t) - math.cos(4 * t)), 0]
            for t in [i * 2 * math.pi / 60 for i in range(61)]
        ]
        heart = Polygon(*heart_pts, color="#FF4D6D", fill_color="#FF4D6D", fill_opacity=0.95, stroke_width=2.5).next_to(sub_pill, RIGHT, buff=0.25)

        cta_row = VGroup(VGroup(like_pill, like_txt), VGroup(comm_pill, comm_txt), VGroup(sub_pill, sub_txt, heart)).arrange(RIGHT, buff=0.45).move_to(DOWN * 0.9)
        footer = Text("@DevloerMath", font_size=24, color="#8B949E").to_edge(DOWN, buff=0.45)

        self.play(Write(takeaway), FadeIn(cta_row), FadeIn(footer), run_time=3.5)
        self.play(heart.animate.scale(1.18), run_time=0.9, rate_func=there_and_back)
        self.play(heart.animate.scale(1.18), run_time=0.9, rate_func=there_and_back)
        self.wait(3.0)
